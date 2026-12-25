// Engine: flags, warm processes, locks, handoff, usage switch, iCloud-safe context, and an API provider against a
// fake server on 127.0.0.1. The claude process is a small fake script: no tokens, no real key.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const src = new URL("../src/", import.meta.url).pathname;
registerHooks({
  resolve(spec, ctx, next) {
    const base = spec.startsWith("@/") ? src + spec.slice(2) : spec.startsWith(".") && ctx.parentURL?.includes("/src/") ? new URL(spec, ctx.parentURL).pathname : null;
    const file = base && [base, `${base}.ts`, `${base}/index.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    return next(file ? pathToFileURL(file).href : spec, ctx);
  },
});

const S = await import("@/lib/claude-stream");
const R = await import("@/lib/router");
const { usageSwitch } = await import("@/lib/auto-route");

test("flags: resumed chats get the new prompt, personal replaces the base prompt, effort is not in the key", () => {
  const args = S.buildClaudeArgs({});
  assert.equal(args[args.indexOf("--system-prompt-snapshot") + 1], "off");
  const inc = S.buildClaudeArgs({ incognito: true, resume: "11111111-1111-1111-1111-111111111111" });
  assert.ok(inc.includes("--no-session-persistence") && !inc.includes("--resume"), "incognito never persists or resumes");
  const personal = R.personalArgs({ connectors: [], appendPrompt: "p" });
  assert.ok(personal.includes("--system-prompt") && !personal.includes("--append-system-prompt"));
  assert.equal(S.spawnKey({ model: "a", effort: "low" }), S.spawnKey({ model: "a", effort: "high" }));
  assert.notEqual(S.spawnKey({ model: "a" }), S.spawnKey({ model: "b" }));
  assert.notEqual(S.spawnKey({ model: "a", incognito: false }), S.spawnKey({ model: "a", incognito: true }));
});

test("context goes in front only when it changed; handoff is one line at the end", () => {
  assert.equal(S.withContext("q", { memory: "" }, undefined), "q");
  assert.match(S.withContext("q", { memory: "core" }, undefined), /<app-context>[\s\S]*core[\s\S]*q$/);
  assert.equal(S.withContext("q", { memory: "core" }, { memory: "core" }), "q");
  const next = S.withContext("q", { memory: "core", hits: "other" }, { memory: "core", hits: "one" });
  assert.ok(next.includes("other") && !next.includes("core"), "new hits do not resend the memory");
  assert.match(S.withContext("q", { facts: "" }, { facts: "x" }), /facts: nu leeg/);
  assert.deepEqual(S.splitMemory("A\n\nMogelijk relevant uit eerder:\n- b"), { memory: "A", hits: "Mogelijk relevant uit eerder:\n- b" });
  assert.deepEqual(S.parseHandoff("Hi\n>> @nova: when?", ["Nova"]), { name: "Nova", question: "when?", rest: "Hi" });
  assert.equal(S.parseHandoff(">> @Nova: when?\nmore", ["Nova"]), null);
  assert.equal(S.parseHandoff(">> @Ghost: hi", ["Nova"]), null);
  const moss = { name: "Moss" };
  const otto = { name: "Otto" };
  assert.deepEqual(S.mentionedBots("No mention here", [moss, otto]), []);
  assert.deepEqual(S.mentionedBots("@Moss what is on my calendar?", [moss, otto]), [moss]);
  assert.deepEqual(S.mentionedBots("Ask @moss, please.", [moss, otto]), [moss]);
  assert.deepEqual(S.mentionedBots("foo@moss.nl", [moss, otto]), []);
  assert.deepEqual(S.mentionedBots("@Moss and @Otto", [moss, otto]), [moss, otto]);
  for (const t of ['"@Moss"', "[@Moss]", "@Moss's agenda?"]) assert.deepEqual(S.mentionedBots(t, [moss, otto]), [moss], t);
  for (const t of ["mail @moss.nl", "foo@moss.nl"]) assert.deepEqual(S.mentionedBots(t, [moss, otto]), [], t);
  assert.equal(S.activityText("Read", { file_path: "/a/notes.md" }), "Reading notes.md");
  assert.equal(S.activityText("mcp__claude_ai_Google_Drive__search_files", {}), "Using Google Drive");
});

test("a Code chat only reads and asks; a chat with an asked bot stays on Claude; the diary is refused before iCloud", async () => {
  const args = R.profileArgs("project", { tools: R.RESEARCH_TOOLS });
  assert.ok(!/Edit|Write|Bash|Task/.test(args[args.indexOf("--tools") + 1]));
  const { mayUseExternalProvider } = await import("@/lib/provider-service");
  const chat = (content) => ({ thread: { id: "c", messages: [{ role: "assistant", content }] }, bots: [], content: "hoi", projects: [], threads: [] });
  assert.equal(mayUseExternalProvider(chat("hallo")), true);
  assert.equal(mayUseExternalProvider(chat("Ok\n\nAsked @Moss: agenda?\n\n@Moss: 10:00")), false);
  const { hardBlockReason } = await import("@/lib/guard");
  const { VAULT_DIR } = await import("@/lib/local-context");
  for (const f of ["Dagboek.md", "Dagboek/2026-12-01.md", "dagboek 2026.md"]) assert.ok(hardBlockReason("Read", { file_path: path.join(VAULT_DIR, f) }, VAULT_DIR), f);
});

test("usage switch: one model down with a reason, only near the limit, not after the reset", () => {
  const pick = { model: "claude-opus-5-6", effort: "high", reason: "x" };
  const at = (utilization, resetsAt) => ({ fiveHour: { utilization, resetsAt }, sevenDay: null });
  assert.equal(usageSwitch(pick, at(0.5, null), 0), pick);
  assert.equal(usageSwitch(pick, at(0.95, 1), 5000), pick);
  assert.deepEqual(usageSwitch(pick, at(0.92, 10), 5000), { model: "claude-sonnet-5-6", effort: "medium", reason: "plan 92% used" });
});

// ---- warm processes, against a fake claude in a temporary HOME ----
const home = fs.mkdtempSync(path.join(os.tmpdir(), "oh-engine-"));
const log = path.join(home, "log.jsonl");
fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
fs.writeFileSync(
  path.join(home, ".local", "bin", "claude"),
  `#!${process.execPath}
const fs = require("fs");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const note = (o) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, ...o }) + "\\n");
note({ start: true });
const sid = "11111111-1111-1111-1111-111111111111";
const done = () => out({ type: "result", session_id: sid, result: "ok", is_error: false });
require("readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  note(m);
  if (m.type === "control_response") return done();
  if (m.type !== "user") return;
  if (m.message.content === "hang") return;
  if (m.message.content === "private")
    return out({ type: "control_request", request_id: "h1", request: { subtype: "hook_callback", input: { tool_name: "Read", tool_input: { file_path: "/x/.env" } } } });
  done();
});
`,
  { mode: 0o755 },
);
const realHome = process.env.HOME;
process.env.HOME = home;
const C = await import("@/lib/claude");
const lines = () => fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const opts = (o) => ({ threadId: "t", prompt: "hi", cwd: home, signal: new AbortController().signal, onEvent: () => {}, ...o });
test.after(() => {
  C.stopAllWarm();
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
});

test("warm: the prepared process answers, another effort does not restart it", async () => {
  C.warmClaude(opts({ effort: "low" }));
  const first = await C.runClaude(opts({ effort: "high", context: { facts: "fact" } }));
  assert.equal(first.warm, true);
  assert.equal(lines().filter((l) => l.start).length, 1);
  assert.equal(lines().find((l) => l.request?.subtype === "apply_flag_settings").request.settings.effortLevel, "high");
  assert.match(lines().find((l) => l.type === "user").message.content, /fact/);
  const second = await C.runClaude(opts({ effort: "high", context: { facts: "fact" }, resume: first.sessionId }));
  assert.equal(second.warm, true);
  assert.equal(lines().filter((l) => l.type === "user").at(-1).message.content, "hi");
});

test("warm never kills a process that is answering; a private file is refused by the hook", async () => {
  const stop = new AbortController();
  const hanging = C.runClaude(opts({ threadId: "busy", prompt: "hang", signal: stop.signal }));
  C.warmClaude(opts({ threadId: "busy", model: "other" }));
  C.warmClaude(opts({ threadId: "w2" }));
  C.warmClaude(opts({ threadId: "w3" }));
  assert.equal(C.warmCount(), 2);
  stop.abort();
  assert.equal((await hanging).stopped, true);
  let blocked = "";
  await C.runClaude(opts({ threadId: "p", prompt: "private", onBlocked: (r) => (blocked = r.reason) }));
  assert.ok(blocked);
  assert.equal(lines().find((l) => l.type === "control_response").response.response.hookSpecificOutput.permissionDecision, "deny");
});

test("locks: one Claude run and one answer per chat, the rest waits in line until Stop", async () => {
  const on = new AbortController();
  const first = await C.takeTurn("engine", on.signal);
  assert.ok(await C.takeTurn("chat:b", on.signal)); // another line is not held up
  const stop = new AbortController();
  const order = [];
  const second = C.takeTurn("engine", stop.signal).then((done) => order.push(["second", !!done]));
  const third = C.takeTurn("engine", on.signal).then((done) => (order.push(["third", !!done]), done));
  stop.abort();
  await second;
  assert.equal(C.isEngineBusy(), true);
  first();
  first(); // releasing twice does not push the next one out
  (await third)();
  assert.deepEqual(order, [["second", false], ["third", true]]);
  assert.equal(C.isEngineBusy(), false);
  assert.equal(await C.takeTurn("engine", stop.signal), null); // already stopped: never joins
});

// ---- API provider: save, test, list, stream, wrong key, timeout, remove ----
test("provider against a fake OpenAI-compatible server on 127.0.0.1", async (t) => {
  const { handleProviderAction, resolveConnectedProvider } = await import("@/lib/provider-service");
  const { streamProviderChat } = await import("@/lib/provider-client");
  const { createKeyStore } = await import("@/lib/provider-keys");
  const good = "sk-made-up-test-key-123456";
  let slow = false;
  const server = http.createServer((req, res) => {
    if (slow) return;
    if (req.headers.authorization !== `Bearer ${good}`) return res.writeHead(401).end(`{"error":{"message":"bad key ${req.headers.authorization}"}}`);
    if (req.url.endsWith("/chat/completions")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"hal"}}]}\n\n');
      return res.end('data: {"choices":[{"delta":{"content":"lo"}}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n\n');
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "tiny-1" }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.closeAllConnections() ?? server.close());
  // The app's URLs stay as they are: only this test sends them to the fake server.
  const fetchFn = (url, init) => fetch(`http://127.0.0.1:${server.address().port}${new URL(url).pathname}`, init);
  const keys = createKeyStore(path.join(home, "keys.json"));
  const deps = { keys, statusCache: new Map(), fetchFn };
  const act = async (action, key) => (await handleProviderAction({ action, id: "openrouter", key }, deps)).body;

  assert.equal((await act("test", good)).ok, true);
  assert.equal(keys.get("openrouter"), null);
  const wrong = await act("save", "sk-made-up-wrong-key-000000");
  assert.equal(wrong.ok, false);
  assert.ok(!JSON.stringify(wrong).includes("wrong-key-000000"), "a key is never echoed");
  assert.equal((await act("save", good)).ok, true);
  assert.ok(deps.statusCache.get("openrouter:main").models.some((m) => JSON.stringify(m).includes("tiny-1")));

  const target = resolveConnectedProvider("openrouter", keys);
  const chat = (o) => streamProviderChat({ ...target, model: "tiny-1", messages: [{ role: "user", content: "hi" }], signal: new AbortController().signal, onDelta: () => {}, fetchFn, ...o });
  const answer = await chat({});
  assert.equal(answer.text, "hallo");
  assert.deepEqual(answer.usage, { in: 3, out: 2 });
  slow = true;
  await assert.rejects(chat({ timeoutMs: 200 }), /time|answer/i);
  slow = false;
  await act("remove");
  assert.ok(!keys.get("openrouter"));
});
