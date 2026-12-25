import test from "node:test";
import assert from "node:assert/strict";

import {
  buildClaudeArgs,
  controlError,
  controlReply,
  denyReply,
  allowReply,
  hookDeny,
  parseClaudeLine,
  startLines,
  turnCost,
  DEFAULT_MODEL,
  GUARD_HOOK_ID,
} from "../src/lib/claude-stream.ts";

const SID = "8942b78f-3554-49dc-9d67-a9879723f3e7";

test("args: print + stream-json + verbose, Sonnet default, never --bare", () => {
  const a = buildClaudeArgs({});
  assert.equal(DEFAULT_MODEL, "sonnet");
  assert.ok(a.includes("-p") && a.includes("--verbose"));
  assert.equal(a[a.indexOf("--output-format") + 1], "stream-json");
  assert.equal(a[a.indexOf("--model") + 1], "sonnet");
  assert.ok(!a.includes("--bare"));
  assert.ok(!a.includes("--resume"));
});

test("args: only a real session id is resumed", () => {
  assert.deepEqual(buildClaudeArgs({ resume: SID }).slice(-2), ["--resume", SID]);
  assert.ok(!buildClaudeArgs({ resume: "--dangerously-skip-permissions" }).includes("--resume"));
  assert.ok(!buildClaudeArgs({ resume: "../x" }).includes("--resume"));
});

test("parse: init, text delta, result", () => {
  assert.deepEqual(parseClaudeLine(JSON.stringify({ type: "system", subtype: "init", session_id: SID, model: "claude-sonnet-5-5" })), {
    kind: "init", sessionId: SID, model: "claude-sonnet-5-5", calendar: null,
  });
  const servers = [{ name: "claude.ai Google Calendar", status: "connected" }, { name: "claude.ai Gmail", status: "needs-auth" }];
  assert.equal(parseClaudeLine(JSON.stringify({ type: "system", subtype: "init", session_id: SID, mcp_servers: servers })).calendar, "connected");
  const delta = { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hal" } } };
  assert.deepEqual(parseClaudeLine(JSON.stringify(delta)), { kind: "delta", text: "hal" });
  const r = parseClaudeLine(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "hallo", session_id: SID, total_cost_usd: 0.0123, modelUsage: { "claude-sonnet-5-5": {} } }));
  assert.deepEqual(r, { kind: "result", sessionId: SID, text: "hallo", isError: false, costUsd: 0.0123, model: "claude-sonnet-5-5", contextTokens: null, contextWindow: null });
});

// Shapes copied from a real run (claude 2.1.325, 19-12): turn 2 of a warm process.
test("hud: context from the last iteration, cost per turn from the cumulative total", () => {
  const line = {
    type: "result", subtype: "success", is_error: false, result: "two", session_id: SID, total_cost_usd: 0.06878,
    usage: {
      input_tokens: 2, cache_creation_input_tokens: 35, cache_read_input_tokens: 50651,
      iterations: [
        { input_tokens: 9, cache_read_input_tokens: 40000, cache_creation_input_tokens: 0 },
        { input_tokens: 2, cache_read_input_tokens: 50651, cache_creation_input_tokens: 35 },
      ],
    },
    // cumulative over the process: must not be used for context
    modelUsage: { "claude-sonnet-5-5": { inputTokens: 4, cacheReadInputTokens: 50651, cacheCreationInputTokens: 50687, contextWindow: 1000000 } },
  };
  const r = parseClaudeLine(JSON.stringify(line));
  assert.equal(r.contextTokens, 50688);
  assert.equal(r.contextWindow, 1000000);
  const two = { ...line, modelUsage: { "claude-haiku-5-5": { costUSD: 0.0004, contextWindow: 200000 }, "claude-sonnet-5-5": { costUSD: 0.009, contextWindow: 1000000 } } };
  assert.equal(parseClaudeLine(JSON.stringify(two)).model, "claude-sonnet-5-5");
  assert.ok(Math.abs(turnCost(r.costUsd, 0.06374) - 0.00504) < 1e-9);
  assert.equal(turnCost(null, 0.5), null);
  assert.equal(turnCost(0.1, 0.5), 0); // a new process restarts its total
});

test("hud: rate_limit_event gives the 5-hour and 7-day windows", () => {
  const ev = {
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed_warning",
      unifiedWindows: {
        five_hour: { utilization: 0.63, resetsAt: 1797682200, status: "allowed" },
        seven_day: { utilization: 0.76, resetsAt: 1797822000, status: "allowed_warning" },
      },
    },
  };
  assert.deepEqual(parseClaudeLine(JSON.stringify(ev)), {
    kind: "limits",
    limits: { fiveHour: { utilization: 0.63, resetsAt: 1797682200 }, sevenDay: { utilization: 0.76, resetsAt: 1797822000 } },
  });
  const partial = { type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.1 } } } };
  assert.deepEqual(parseClaudeLine(JSON.stringify(partial)).limits, { fiveHour: { utilization: 0.1, resetsAt: null }, sevenDay: null });
});

test("parse: ignores subagent text, other events and garbage", () => {
  const sub = { type: "stream_event", parent_tool_use_id: "toolu_1", event: { type: "content_block_delta", delta: { type: "text_delta", text: "x" } } };
  assert.equal(parseClaudeLine(JSON.stringify(sub)).kind, "ignore");
  assert.equal(parseClaudeLine(JSON.stringify({ type: "rate_limit_event" })).kind, "ignore");
  assert.equal(parseClaudeLine("not json").kind, "ignore");
  assert.equal(parseClaudeLine("null").kind, "ignore");
});

test("args: permission prompts go to Kompas over stdin, in default mode", () => {
  const a = buildClaudeArgs({});
  const val = (f) => a[a.indexOf(f) + 1];
  assert.equal(val("--input-format"), "stream-json");
  assert.equal(val("--permission-prompts"), "host");
  assert.equal(val("--permission-prompt-tool"), "stdio");
  assert.equal(val("--permission-mode"), "default");
  assert.ok(!a.includes("none"));
  assert.ok(!a.some((x) => /skip-permissions|bypass/i.test(x)));
});

test("stdin: hook on every tool first, then the message", () => {
  const [init, user] = startLines("hoi").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(init.request.subtype, "initialize");
  assert.deepEqual(init.request.hooks.PreToolUse, [{ matcher: null, hookCallbackIds: [GUARD_HOOK_ID] }]);
  assert.deepEqual(user.message, { role: "user", content: "hoi" });
});

test("control: parse a request, answer allow / deny / hook deny / error", () => {
  const req = { type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Write", input: { file_path: "/tmp/x" } } };
  assert.deepEqual(parseClaudeLine(JSON.stringify(req)), { kind: "control", requestId: "r1", request: req.request });
  assert.equal(parseClaudeLine(JSON.stringify({ type: "control_request", request: {} })).kind, "ignore");
  const allow = JSON.parse(controlReply("r1", allowReply({ file_path: "/tmp/x" })));
  assert.deepEqual(allow, { type: "control_response", response: { subtype: "success", request_id: "r1", response: { behavior: "allow", updatedInput: { file_path: "/tmp/x" } } } });
  assert.deepEqual(JSON.parse(controlReply("r2", denyReply("nee"))).response.response, { behavior: "deny", message: "nee" });
  assert.equal(JSON.parse(controlReply("r3", hookDeny("x"))).response.response.hookSpecificOutput.permissionDecision, "deny");
  assert.deepEqual(JSON.parse(controlError("r4", "niet")).response, { subtype: "error", request_id: "r4", error: "niet" });
});
