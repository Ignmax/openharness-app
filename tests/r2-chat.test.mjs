// Round 2, bugs 1 (the hook), 2, 3 and 4, through the real chat route against a fake claude in a temporary HOME.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const src = new URL("../src/", import.meta.url).pathname;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "next/server") return next("next/server.js", ctx);
    const base = spec.startsWith("@/") ? src + spec.slice(2) : spec.startsWith(".") && ctx.parentURL?.includes("/src/") ? new URL(spec, ctx.parentURL).pathname : null;
    const file = base && [base, `${base}.ts`, `${base}/index.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    return next(file ? pathToFileURL(file).href : spec, ctx);
  },
});

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-r2c-")));
const log = path.join(home, "log.jsonl");
const go = path.join(home, "go");
const GONE = "22222222-2222-2222-2222-222222222222";
fs.mkdirSync(path.join(home, ".local/bin"), { recursive: true });
fs.writeFileSync(
  path.join(home, ".local/bin/claude"),
  `#!${process.execPath}
const fs = require("fs");
if (process.argv.includes("auth")) { console.log('{"loggedIn":true}'); process.exit(0); }
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const note = (o) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + "\\n");
const gone = process.argv.includes("${GONE}");
const done = (text) => out({ type: "result", subtype: "success", session_id: "11111111-1111-1111-1111-111111111111", result: text, is_error: false });
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "control_response") {
    note({ answered: m.response });
    if (m.response.request_id === "h") out({ type: "control_request", request_id: "p", request: { subtype: "can_use_tool", tool_name: "Bash", tool_use_id: "t1", input: { command: "cat a" } } });
    if (m.response.request_id === "p") done("hooked");
    return;
  }
  if (m.type !== "user") return;
  if (gone) {
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: "${GONE}", errors: ["No conversation found with session ID: ${GONE}"] });
    return process.exit(1);
  }
  const text = m.message.content;
  note({ prompt: text, extras: [process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, process.env.CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS] });
  if (text.includes("hooktest")) return out({ type: "control_request", request_id: "h", request: { subtype: "hook_callback", callback_id: "kompas_guard", input: { hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "t1", cwd: process.cwd() + "/sub", tool_input: { command: "cat a" } } } });
  if (!text.includes("slow")) return done("answer to " + text.split("\\n").at(-1));
  const wait = setInterval(() => fs.existsSync(${JSON.stringify(go)}) && (clearInterval(wait), done("answer to slow")), 20);
});
`,
  { mode: 0o755 },
);
const realHome = process.env.HOME;
process.env.HOME = home;
process.env.OPENHARNESS_DATA = path.join(home, "data");

const { GET, POST } = await import("@/app/api/chat/route");
const C = await import("@/lib/claude");
const { loadState, updateState } = await import("@/lib/store");
test.after(() => {
  C.stopAllWarm();
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
});

const bot = loadState().bots[0].id;
const chat = (id, more = {}) => updateState((s) => void s.threads.push({ id, title: id, kind: "side", bots: [bot], updatedAt: "x", messages: [], ...more }));
// Send, then follow the answer. `signal` is Stop on that message.
const call = (body) => POST(new Request("http://127.0.0.1:3000/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const post = async (threadId, content, signal) => {
  const res = await call({ threadId, content });
  if (!res.ok) return res;
  const { messageId } = await res.json();
  signal?.addEventListener("abort", () => void call({ stop: true, threadId, messageId, drop: true }), { once: true });
  return GET(new Request(`http://127.0.0.1:3000/api/chat?message=${messageId}`));
};
const events = async (res) => (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const said = (id) => loadState().threads.find((t) => t.id === id).messages.filter((m) => m.role !== "system").map((m) => m.content);
const until = async (check) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(check(), "timed out");
};
const prompts = () => fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.prompt);

test("a message that comes while the engine is busy is saved at once and answered in order", async () => {
  chat("a");
  chat("b");
  const first = await post("a", "slow one");
  await until(() => fs.existsSync(log));
  const other = await post("b", "two");
  const same = await post("a", "three");
  const stop = new AbortController();
  const stopped = await post("b", "stopped while waiting", stop.signal);
  for (const res of [first, other, same, stopped]) assert.equal(res.status, 200);
  assert.deepEqual(said("a"), ["slow one", "three"]);
  assert.deepEqual(said("b"), ["two", "stopped while waiting"]);
  stop.abort();
  fs.writeFileSync(go, "");
  const [, b, a, gone] = await Promise.all([first, other, same, stopped].map(events));
  assert.equal(b[0].type, "queued");
  assert.equal(b.at(-1).type, "done");
  assert.equal(a.at(-1).type, "done");
  assert.equal(gone.at(-1).type, "dropped");
  assert.deepEqual(said("a"), ["slow one", "answer to slow", "three", "answer to three"]);
  assert.deepEqual(said("b"), ["two", "answer to two"]);
});

test("a task that is due while de gebruiker chats waits its turn instead of failing", async () => {
  const { runTask, taskStore, applyTask } = await import("@/lib/tasks");
  const { taskRunner } = await import("@/lib/run-once");
  const id = taskStore.update((d) => applyTask(d, { action: "create", title: "T", prompt: "task work", botId: bot }, { now: Date.now(), id: "1" }));
  fs.rmSync(go, { force: true });
  chat("c");
  const talking = await post("c", "slow two");
  await until(() => C.isEngineBusy());
  const run = runTask(id, taskRunner);
  await until(() => loadState().threads.some((t) => t.task === id && t.messages.length));
  fs.writeFileSync(go, "");
  await events(talking);
  await run;
  assert.equal(taskStore.load().tasks[0].last.ok, true, taskStore.load().log[0]?.result);
});

test("a chat whose Claude session is gone starts a new one and is told what was said", async () => {
  chat("g", {
    claudeSessionId: GONE,
    route: { cwd: path.join(os.tmpdir(), "kompas-personal") },
    messages: [{ id: "m1", role: "user", content: "my colour is teal" }, { id: "m2", role: "assistant", content: "noted" }],
  });
  const out = await events(await post("g", "which colour"));
  assert.equal(out.at(-1).type, "done");
  assert.equal(said("g").at(-1), "answer to which colour");
  assert.match(prompts().at(-1).prompt, /my colour is teal[\s\S]*which colour/);
  assert.equal(loadState().threads.find((t) => t.id === "g").claudeSessionId, "11111111-1111-1111-1111-111111111111");
});

test("the engine leaves claude's own memory and git instructions out", () => {
  assert.deepEqual(prompts().at(-1).extras, ["1", "1"]);
});

test("every command is sent to the app, with the folder it runs in and the folder of the chat", async () => {
  let asked = null;
  await C.runClaude({ threadId: "h", prompt: "hooktest", cwd: home, signal: new AbortController().signal, onEvent: () => {}, onPermission: async (req) => ((asked = req), { allow: false, message: "no" }) });
  const answers = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.answered);
  assert.equal(answers.find((l) => l.answered.request_id === "h").answered.response.hookSpecificOutput?.permissionDecision, "ask");
  assert.deepEqual([asked.cwd, asked.root], [path.join(home, "sub"), home]);
});

test("a project without account memory neither reads nor writes it, also not through an asked bot", async () => {
  const { planRun, planAsk } = await import("@/lib/run-plan");
  const { changeMemory, readWorkspaceFiles } = await import("@/lib/store");
  changeMemory((m) => `${m.trimEnd()}\n- zebrafeit\n`);
  updateState((s) => void s.projects.push({ id: "pm", name: "Apart", icon: "star", color: 0, desc: "", instructions: "", bots: [], files: [], pinned: false, archived: false, updatedAt: 1, useAccountMemory: false }));
  const thread = { id: "iso", title: "iso", kind: "side", bots: [bot], projectId: "pm", updatedAt: "x", messages: [] };
  const plan = await planRun(thread, "onthoud dat ik kaas lust", []);
  assert.equal(plan.memory, undefined);
  assert.doesNotMatch(readWorkspaceFiles().memory, /kaas/);
  assert.doesNotMatch(JSON.stringify(plan.context), /zebrafeit/);
  const asked = await planAsk(thread, loadState().bots[0], "wat weet je?");
  assert.doesNotMatch(JSON.stringify(asked.context), /zebrafeit/);
  const open = await planRun({ ...thread, projectId: undefined }, "wat weet je?", []);
  assert.match(JSON.stringify(open.context), /zebrafeit/);
});

test("what the bot is told about remembering and about de gebruiker is true: account memory on, off and private", async () => {
  const { planRun, planAsk } = await import("@/lib/run-plan");
  updateState((s) => void (s.me.about = "houdt van zeilen"));
  const base = { id: "mem", title: "mem", kind: "side", bots: [bot], updatedAt: "x", messages: [] };
  const told = (plan) => plan.profileArgs[plan.profileArgs.indexOf("--system-prompt") + 1];
  const on = told(await planRun(base, "hoi", []));
  assert.match(on, /slaat de app dat zelf op/);
  assert.match(on, /houdt van zeilen/);
  for (const plan of [await planRun({ ...base, projectId: "pm" }, "hoi", []), await planAsk({ ...base, projectId: "pm" }, loadState().bots[0], "hoi")]) {
    assert.match(told(plan), /niets opgeslagen/);
    assert.doesNotMatch(told(plan), /slaat de app dat zelf op|houdt van zeilen/);
  }
  const secret = await planRun({ ...base, incognito: true }, "onthoud dat ik drop lust", []);
  assert.equal(secret.memory, undefined);
  assert.match(told(secret), /niets opgeslagen/);
  assert.doesNotMatch(told(secret), /slaat de app dat zelf op|houdt van zeilen/);
  assert.doesNotMatch(JSON.stringify(secret.context), /zebrafeit/);
});

test("a folder project does not resume a session that had the memory; a chat that leaves an isolated project stays out of search", async () => {
  const { planRun } = await import("@/lib/run-plan");
  const { applyPersonal } = await import("@/lib/personal");
  const dir = fs.mkdtempSync(path.join(home, "code-"));
  updateState((s) => void s.projects.push({ id: "cp", name: "Code", icon: "star", color: 0, desc: "", instructions: "", bots: [], files: [], pinned: false, archived: false, updatedAt: 1, code: true, folder: dir }));
  const t = { id: "cd", title: "cd", kind: "side", bots: [bot], projectId: "cp", updatedAt: "x", messages: [], claudeSessionId: GONE };
  const on = await planRun(t, "hoi", []);
  assert.equal(on.cwd, dir, on.note);
  const later = { ...t, route: { ...on.route, cwd: on.cwd } };
  assert.equal((await planRun(later, "hoi", [])).resume, GONE);
  updateState((s) => void (s.projects.find((p) => p.id === "cp").useAccountMemory = false));
  assert.equal((await planRun(later, "hoi", [])).resume, null);

  chat("out", { projectId: "pm", messages: [{ id: "o1", role: "user", content: "onze giraffe heet Karel" }] });
  updateState((s) => void applyPersonal(s, { action: "chat.save", id: "out", projectId: null }, { now: 1, id: "x" }));
  const { memoryFor } = await import("@/lib/memory");
  assert.doesNotMatch(await memoryFor({ botIds: [bot], text: "giraffe Karel", threadId: "other" }), /giraffe/);
});

test("switching account memory off halfway starts a new session that still knows the chat, not the memory", async () => {
  updateState((s) => void s.projects.push({ id: "half", name: "Half", icon: "star", color: 0, desc: "", instructions: "", bots: [], files: [], pinned: false, archived: false, updatedAt: 1 }));
  chat("sw", { projectId: "half" });
  await events(await post("sw", "mijn boot is rood"));
  assert.match(prompts().at(-1).prompt, /zebrafeit/);
  const { planRun } = await import("@/lib/run-plan");
  const now = () => loadState().threads.find((t) => t.id === "sw");
  assert.equal((await planRun(now(), "hoi", [])).resume, now().claudeSessionId);
  updateState((s) => void (s.projects.find((p) => p.id === "half").useAccountMemory = false));
  assert.equal((await planRun(now(), "hoi", [])).resume, null);
  await events(await post("sw", "welke kleur"));
  assert.match(prompts().at(-1).prompt, /mijn boot is rood[\s\S]*welke kleur/);
  assert.doesNotMatch(prompts().at(-1).prompt, /zebrafeit/);
  assert.equal((await planRun(now(), "hoi", [])).resume, now().claudeSessionId);
});

test("the personal route refuses odd bodies and too big files, and previews only registered project files", async () => {
  const R = await import("@/app/api/personal/route");
  const { writeProjectFile } = await import("@/lib/store");
  const send = (body) => R.POST(new Request("http://127.0.0.1:3000/api/personal", { method: "POST", body }));
  assert.equal((await send("null")).status, 400);
  assert.equal((await send("[]")).status, 400);
  const big = await send(JSON.stringify({ action: "project.addFile", data: "a".repeat(10_000_001) }));
  assert.equal(big.status, 400);
  assert.equal((await big.json()).error, "This file is too big.");
  writeProjectFile("pv", "f1", "inhoud");
  updateState((s) => void s.projects.push({ id: "pv", name: "V", icon: "star", color: 0, desc: "", instructions: "", bots: [], files: [{ id: "f1", name: "a.txt", size: 6 }], pinned: false, archived: false, updatedAt: 1 }));
  const get = (query) => R.GET(new Request(`http://127.0.0.1:3000/api/personal?${query}`));
  assert.equal((await get("project=pv")).status, 400);
  assert.equal((await get("project=pv&file=f2")).status, 404);
  assert.equal((await get("project=no&file=f1")).status, 404);
  assert.deepEqual(await (await get("project=pv&file=f1")).json(), { name: "a.txt", size: 6, text: "inhoud" });
});

test("a bot with its own external model answers with that model, and what must stay on Claude says so", async (t) => {
  const { providerKeys } = await import("@/lib/provider-keys");
  providerKeys.set("openrouter", "sk-made-up-test-key-123456");
  const pick = { model: "api:openrouter/tiny-1", effort: "auto" };
  updateState((s) => {
    const base = s.bots.find((b) => b.id === bot);
    s.bots.push({ ...base, id: "plain", connectors: [], pick }, { ...base, id: "planner", connectors: ["calendar"], pick });
  });
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    asked.push(JSON.parse(init.body).model);
    return new Response('data: {"choices":[{"delta":{"content":"from tiny"}}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
  });
  chat("ext", { bots: ["plain"] });
  await events(await post("ext", "wat is de hoofdstad van Peru"));
  assert.deepEqual(asked, ["tiny-1"]);
  assert.equal(said("ext").at(-1), "from tiny");
  chat("own", { bots: ["plain"], pick: { model: "auto", effort: "auto" } }); // the owner chose Auto for this chat
  await events(await post("own", "wat is de hoofdstad van Peru"));
  chat("kept", { bots: ["planner"] });
  await events(await post("kept", "wat is de hoofdstad van Peru"));
  assert.equal(asked.length, 1);
  assert.match(JSON.stringify(loadState().threads.find((x) => x.id === "kept").messages), /kept on Claude, not sent to/);
});
