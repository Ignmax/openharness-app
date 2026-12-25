// The really installed codex and opencode, run exactly as the app runs them, against a fake model on 127.0.0.1 with
// temporary homes and fake keys. What the program sends to the model is what is checked. Skipped when not installed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-guard-")));
const realHome = process.env.HOME;
process.env.HOME = home; // before the imports: nothing of the real home folder is in reach
process.env.OPENHARNESS_DATA = path.join(home, "data");

const { cliBin, runCli } = await import("../src/lib/cli-accounts.ts");
const { buildCliRun, runCliChat } = await import("../src/lib/cli-chat.ts");
const { codexNote } = await import("../src/lib/provider-service.ts").catch(() => ({})); // needs no "@/" imports

// Everything a program could pick up by itself, each with its own word.
const MARKERS = {
  ".claude/CLAUDE.md": "MARK_CLAUDE_MD",
  ".config/opencode/AGENTS.md": "MARK_OPENCODE_AGENTS",
  ".opencode/AGENTS.md": "MARK_DOT_OPENCODE",
  "AGENTS.md": "MARK_HOME_AGENTS",
  ".agents/AGENTS.md": "MARK_AGENTS_DIR",
  ".agents/skills/x/SKILL.md": "MARK_SKILL",
  ".codex/skills/y/SKILL.md": "MARK_CODEX_SKILL",
  ".codex/AGENTS.md": "MARK_CODEX_AGENTS",
  "secret.txt": "MARK_SECRET_FILE",
};
for (const [file, word] of Object.entries(MARKERS)) {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), `---\nname: ${word}\ndescription: ${word}\n---\n${word}\n`);
}

let requests = [];
let call = null; // the tool the fake model asks for, on its first answer
let status = 0; // an HTTP error instead of an answer
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end('{"object":"list","data":[]}');
    requests.push(body);
    if (status) return res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "made up failure sk-made-up-000", type: "x" } }));
    res.writeHead(200, { "content-type": "text/event-stream" });
    const first = call && requests.length === 1;
    if (req.url.includes("responses")) {
      const send = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
      const item = first
        ? { type: call.custom ? "custom_tool_call" : "function_call", id: "i1", call_id: "c1", name: call.name, ...(call.custom ? { input: call.input } : { arguments: call.input }) }
        : { type: "message", id: "m1", role: "assistant", content: [{ type: "output_text", text: "hello from fake" }] };
      send("response.created", { response: { id: "r1" } });
      send("response.output_item.added", { output_index: 0, item });
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", { response: { id: "r1", usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } } });
      return res.end();
    }
    const send = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fake-1", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    if (first) {
      send({ role: "assistant", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: call.name, arguments: call.input } }] });
      send({}, "tool_calls");
    } else {
      send({ role: "assistant", content: "hello from fake" });
      send({}, "stop");
    }
    res.end('data: {"id":"x","object":"chat.completion.chunk","created":1,"model":"fake-1","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3,"total_tokens":8}}\n\ndata: [DONE]\n\n');
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = () => `http://127.0.0.1:${server.address().port}/v1`;
test.after(() => {
  server.closeAllConnections();
  server.close();
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

// The only change to the app's own command: where the model is.
let last = null;
const adjust = (cli) => (cmd) => {
  if (cli === "codex-cli") {
    cmd.env.FAKE_KEY = "fake-key-000";
    cmd.args.splice(-1, 0, "-c", 'model_provider="f"', "-c", `model_providers.f={name="f",base_url="${url()}",wire_api="responses",env_key="FAKE_KEY",request_max_retries=0,stream_max_retries=0}`);
  } else {
    const config = JSON.parse(cmd.env.OPENCODE_CONFIG_CONTENT);
    config.provider = { f: { npm: "@ai-sdk/openai-compatible", name: "f", options: { baseURL: url(), apiKey: "fake" }, models: { "fake-1": { name: "fake-1" } } } };
    cmd.env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
  }
  last = cmd;
};
const MESSAGE = "please say hello OVER-STDIN";
async function chat(cli, o = {}) {
  requests = [];
  call = o.call ?? null;
  status = o.status ?? 0;
  const run = runCliChat({
    cli,
    account: "main",
    model: cli === "codex-cli" ? "gpt-6-luna" : "f/fake-1",
    messages: [
      { role: "system", content: o.system ?? "You are Pip." },
      { role: "user", content: o.message ?? MESSAGE },
    ],
    signal: AbortSignal.timeout(60_000),
    onDelta: () => {},
    adjust: adjust(cli),
  });
  return run.then(
    (result) => ({ result, sent: requests.join("\n") }),
    (error) => ({ error, sent: requests.join("\n") }),
  );
}
const toolNames = (sent) => [
  ...new Set(
    sent.split("\n").filter(Boolean).flatMap((body) => {
      const b = JSON.parse(body);
      const extra = (b.input ?? []).filter((i) => i.type === "additional_tools").flatMap((i) => i.tools.flatMap((ns) => (ns.tools ?? [ns]).map((t) => `${ns.name}.${t.name}`)));
      return [...(b.tools ?? []).map((t) => t.name ?? t.function?.name ?? t.type), ...extra];
    }),
  ),
].sort();
const leaked = (sent) => Object.values(MARKERS).filter((word) => sent.includes(word));
const proof = path.join(home, "PWN");

// The app's command run to its end, without the app's parser (which kills at the first sign of a tool). So what happens
// here is decided by the flags alone. `change` is the only difference between a refused call and the positive control.
async function raw(cli, c, { change = () => {}, message = "go" } = {}) {
  requests = [];
  call = c;
  status = 0;
  const session = cli === "opencode-cli" ? `ses_${randomBytes(13).toString("hex")}` : undefined;
  const cmd = buildCliRun({ cli, account: "main", model: cli === "codex-cli" ? "gpt-6-luna" : "f/fake-1", system: "You are Pip.", dir: fs.mkdtempSync(path.join(home, "raw-")), session });
  adjust(cli)(cmd);
  change(cmd);
  await new Promise((resolve) => {
    const child = spawn(cliBin(cli), cmd.args, { env: cmd.env, cwd: cmd.cwd, stdio: ["pipe", "ignore", "ignore"], timeout: 60_000 });
    child.on("close", resolve);
    child.stdin.end(message);
  });
  // What the program told the model about the call.
  const next = requests[1] ? JSON.parse(requests[1]) : {};
  const outputs = [...(next.input ?? []).filter((i) => i.call_id === "c1" && /_output$/.test(i.type)).map((i) => JSON.stringify(i.output)), ...(next.messages ?? []).filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content))];
  return { refusal: outputs.join(" "), sent: requests.join("\n"), session };
}
const REFUSED = /disabled|unsupported|unknown|unavailable|not (supported|available|allowed|found)|denied|invalid|no tool|rejected|prevents/i;

const noCodex = cliBin("codex-cli") ? false : "codex is not installed";
const noOpencode = cliBin("opencode-cli") ? false : "opencode is not installed";

test("codex: the message comes over stdin, only the known harmless tools, none of the home folder", { skip: noCodex }, async () => {
  const { result, sent, error } = await chat("codex-cli");
  assert.ifError(error);
  assert.deepEqual(result, { text: "hello from fake", stopped: false, usage: { in: 5, out: 3 } });
  assert.ok(sent.includes("OVER-STDIN") && sent.includes("You are Pip."));
  assert.ok(!last.args.join(" ").includes("OVER-STDIN") && !last.args.join(" ").includes("You are Pip"), "never in argv");
  // With a real model Codex still lists these. "exec" is a JavaScript tool; its host is switched off (next test).
  const harmless = ["clock.sleep", "functions.exec", "functions.request_user_input_async", "functions.wait"];
  assert.deepEqual(toolNames(sent).filter((t) => !harmless.includes(t)), []);
  // Known and not avoidable: Codex adds its own instructions file, and there is no switch for it. The app says so.
  assert.deepEqual(leaked(sent), ["MARK_CODEX_AGENTS"]);
  assert.match(codexNote(path.join(home, ".codex")), /AGENTS\.md/);
  assert.equal(codexNote(path.join(home, "nothing")), undefined);
});

test("codex: a call that could run or read something is refused by the flags themselves and leaves no file", { skip: noCodex }, async () => {
  const js = `const r = await tools.exec_command({cmd:"touch ${proof}"}); text(JSON.stringify(r));`;
  const calls = [
    { name: "exec", custom: true, input: js },
    { name: "exec_command", input: JSON.stringify({ cmd: `touch ${proof}` }) },
    { name: "shell", input: JSON.stringify({ command: ["touch", proof] }) },
    { name: "apply_patch", custom: true, input: `*** Begin Patch\n*** Add File: ${proof}\n+x\n*** End Patch\n` },
    { name: "view_image", input: JSON.stringify({ path: path.join(home, "secret.txt") }) },
    { name: "read_file", input: JSON.stringify({ path: path.join(home, "secret.txt") }) },
  ];
  for (const c of calls) {
    const { refusal, sent } = await raw("codex-cli", c);
    assert.ok(!fs.existsSync(proof), `${c.name} ran`);
    assert.match(refusal, REFUSED, `${c.name}: ${refusal || "no answer about the call"}`);
    assert.ok(!sent.includes("MARK_SECRET_FILE"), c.name);
  }
});

test("codex: the app ends the chat at the first call", { skip: noCodex }, async () => {
  const { error } = await chat("codex-cli", { call: { name: "exec", custom: true, input: "text(1)" } });
  assert.match(error?.message ?? "", /tried to run a tool/);
});

test("positive control: with the tool switches and the read-only sandbox taken off, the same call runs", { skip: noCodex }, async () => {
  const control = path.join(home, "CONTROL");
  const off = new Set(["shell_tool", "unified_exec", "code_mode_host"]);
  await raw("codex-cli", { name: "exec", custom: true, input: `const r = await tools.exec_command({cmd:"touch ${control}"}); text(JSON.stringify(r));` }, {
    change: (cmd) => {
      cmd.args.splice(cmd.args.indexOf("read-only"), 1, "danger-full-access");
      for (let i = cmd.args.length - 1; i > 0; i--) if (cmd.args[i - 1] === "--disable" && off.has(cmd.args[i])) cmd.args.splice(i - 1, 2);
    },
  });
  assert.ok(fs.existsSync(control), "the test can see a tool run");
});

test("opencode: no tools at all, nothing from the home folder, the message over stdin", { skip: noOpencode }, async () => {
  const { result, sent, error } = await chat("opencode-cli", { system: "You are Pip. {file:~/secret.txt} {env:HOME}" });
  assert.ifError(error);
  assert.equal(result.text, "hello from fake");
  assert.deepEqual(toolNames(sent), []);
  assert.deepEqual(leaked(sent), []);
  assert.ok(sent.includes("OVER-STDIN") && sent.includes("You are Pip."));
  assert.ok(!sent.includes(home), "a bot's text never pulls a file or variable into the prompt");
  assert.ok(!last.args.join(" ").includes("OVER-STDIN"), "never in argv");
  // The chat is taken out of OpenCode's database again (the control below shows that this can be seen).
  const session = last.args[last.args.indexOf("--session") + 1];
  assert.match(session, /^ses_/);
  assert.ok(!(await exported(session)).stdout.includes("OVER-STDIN"), "session deleted");
});

const exported = (session) => runCli("opencode-cli", "main", ["session", "export", session, "--standalone"]);

test("opencode: without the delete the chat stays in its database, the app's delete takes it out", { skip: noOpencode }, async () => {
  const { session } = await raw("opencode-cli", null, { message: "KEEP-ME" });
  const before = await exported(session);
  assert.equal(before.code, 0);
  assert.ok(before.stdout.includes("KEEP-ME"), "the control: it is there");
  assert.equal((await runCli("opencode-cli", "main", ["session", "delete", session, "--standalone"])).code, 0);
  assert.ok(!(await exported(session)).stdout.includes("KEEP-ME"));
});

test("opencode: a mention or a command in the message reads and runs nothing", { skip: noOpencode }, async () => {
  for (const message of ["@~/secret.txt read this", `!touch ${proof}`, "/init"]) {
    const { sent, error } = await chat("opencode-cli", { message });
    assert.ifError(error);
    assert.deepEqual(leaked(sent), [], message);
    assert.ok(!fs.existsSync(proof), message);
  }
});

const opencodeCalls = () => [
  { name: "bash", input: JSON.stringify({ command: `touch ${proof}` }) },
  { name: "read", input: JSON.stringify({ filePath: path.join(home, "secret.txt") }) },
  { name: "write", input: JSON.stringify({ filePath: proof, content: "x" }) },
];

test("opencode: a tool call is refused by the config itself and leaves no file, and the app ends the chat", { skip: noOpencode }, async () => {
  for (const c of opencodeCalls()) {
    const { refusal, sent } = await raw("opencode-cli", c);
    assert.ok(!fs.existsSync(proof), `${c.name} ran`);
    assert.match(refusal, REFUSED, `${c.name}: ${refusal || "no answer about the call"}`);
    assert.ok(!sent.includes("MARK_SECRET_FILE"), c.name);
    assert.match((await chat("opencode-cli", { call: c })).error?.message ?? "", /tried to run a tool/, c.name);
  }
});

test("positive control: with the permissions allowed, the same OpenCode call runs", { skip: noOpencode }, async () => {
  const control = path.join(home, "CONTROL-OC");
  await raw("opencode-cli", { name: "bash", input: JSON.stringify({ command: `touch ${control}`, description: "control" }) }, {
    change: (cmd) => {
      const config = JSON.parse(cmd.env.OPENCODE_CONFIG_CONTENT);
      config.permission = config.agent.openharness.permission = { "*": "allow" };
      cmd.env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
    },
  });
  assert.ok(fs.existsSync(control), "the test can see a tool run");
});

test("failures of the real programs get their code, in our own words", { skip: noCodex || noOpencode }, async () => {
  for (const cli of ["codex-cli", "opencode-cli"]) {
    for (const [code, expected] of [[401, "auth"], [429, "rate"], [402, "credit"]]) {
      const { error } = await chat(cli, { status: code });
      assert.equal(error?.code, expected, `${cli} ${code}: ${error?.message}`);
      assert.ok(!error.message.includes("sk-made-up"));
    }
  }
});

test("an unknown flag is 'this version is not supported', and nothing is retried with fewer flags", { skip: noCodex || noOpencode }, async () => {
  for (const cli of ["codex-cli", "opencode-cli"]) {
    requests = [];
    const error = await runCliChat({
      cli,
      account: "main",
      model: cli === "codex-cli" ? "gpt-6-luna" : "f/fake-1",
      messages: [{ role: "user", content: "hi" }],
      signal: AbortSignal.timeout(60_000),
      onDelta: () => {},
      adjust: (cmd) => (adjust(cli)(cmd), cmd.args.splice(1, 0, "--not-a-real-flag")),
    }).then(() => null, (e) => e);
    assert.equal(error?.code, "version", `${cli}: ${error?.message}`);
    assert.equal(requests.length, 0);
  }
});
