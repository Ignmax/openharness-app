// Testers T1, T9, T10: an answer belongs to the server, Stop, one answer per card, the keys of a question.
// Through the real routes against a fake claude in a temporary HOME.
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

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-v1-")));
const go = path.join(home, "go");
fs.mkdirSync(path.join(home, ".local/bin"), { recursive: true });
fs.writeFileSync(
  path.join(home, ".local/bin/claude"),
  `#!${process.execPath}
const fs = require("fs");
if (process.argv.includes("auth")) { console.log('{"loggedIn":true}'); process.exit(0); }
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const done = (text) => out({ type: "result", subtype: "success", session_id: "11111111-1111-1111-1111-111111111111", result: text, is_error: false,
  usage: { input_tokens: 4000 }, modelUsage: { "claude-haiku-4-5": { costUSD: 0, contextWindow: 200000 } } });
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "control_response") return done("card answered");
  if (m.type !== "user") return;
  const text = m.message.content.split("\\n").at(-1);
  if (text.includes("card")) return out({ type: "control_request", request_id: "p", request: { subtype: "can_use_tool", tool_name: "Bash", tool_use_id: "t1", input: { command: "touch x" } } });
  if (!text.includes("slow")) return done("answer to " + text);
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "half " } } });
  const wait = setInterval(() => fs.existsSync(${JSON.stringify(go)}) && (clearInterval(wait), done("half whole")), 20);
});
`,
  { mode: 0o755 },
);
const realHome = process.env.HOME;
process.env.HOME = home;
process.env.OPENHARNESS_DATA = path.join(home, "data");

const chatRoute = await import("@/app/api/chat/route");
const approvalsRoute = await import("@/app/api/approvals/route");
const personalRoute = await import("@/app/api/personal/route");
const C = await import("@/lib/claude");
const live = await import("@/lib/run-live");
const { optionKey, stopTargets } = await import("../src/components/personal/picker.ts");
const { loadState, updateState } = await import("@/lib/store");
test.after(() => {
  C.stopAllWarm();
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
});

const bot = loadState().bots[0].id;
const chat = (id) => updateState((s) => void s.threads.push({ id, title: id, kind: "side", bots: [bot], updatedAt: "x", messages: [] }));
const thread = (id) => loadState().threads.find((t) => t.id === id);
const said = (id) => thread(id).messages.filter((m) => m.role !== "system").map((m) => m.content);
const req = (url, body) => new Request(`http://127.0.0.1:3000/api/${url}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const send = async (threadId, content, id) => (await (await chatRoute.POST(req("chat", { threadId, content, id }))).json()).messageId;
const stop = (threadId, messageId, drop = true) => chatRoute.POST(req("chat", { stop: true, threadId, messageId, drop }));
const follow = async (messageId) => chatRoute.GET(req(`chat?message=${messageId}`));
const all = async (messageId) => (await (await follow(messageId)).text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
// Reads until an event of this kind, then walks away, like a page that is reloaded.
const readUntil = async (messageId, type) => {
  const reader = (await follow(messageId)).body.getReader();
  let text = "";
  for (;;) {
    text += new TextDecoder().decode((await reader.read()).value);
    const hit = text.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === type);
    if (hit) return (await reader.cancel(), hit);
  }
};
const until = async (check) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(check(), "timed out");
};

test("an answer goes on when the page leaves, and a new page hears all of it once", async () => {
  chat("reload");
  fs.rmSync(go, { force: true });
  const id = await send("reload", "slow one");
  await readUntil(id, "delta"); // and the page is gone
  assert.deepEqual((await (await chatRoute.GET(req("chat"))).json()).runs.map((r) => r.messageId), [id]);
  const again = all(id);
  fs.writeFileSync(go, "");
  const events = await again;
  assert.equal(events.filter((e) => e.type === "delta").map((e) => e.text).join(""), "half ");
  assert.equal(events.at(-1).type, "done");
  assert.deepEqual(said("reload"), ["slow one", "half whole"]);
});

test("a card of that answer can still be answered, and only once", async () => {
  chat("card");
  const id = await send("card", "card please");
  const first = await readUntil(id, "approval");
  const card = (await readUntil(id, "approval")).approval; // after the reload it is told again
  assert.equal(card.id, first.approval.id);
  const decide = (decision) => approvalsRoute.POST(req("approvals", { approvalId: card.id, decision }));
  const answers = await Promise.all([decide("allow_once"), decide("allow_once")]);
  assert.deepEqual(answers.map((r) => r.status), [200, 200]); // the second click is no error
  assert.equal((await decide("deny")).status, 200);
  assert.equal(loadState().pendingApprovals.find((a) => a.id === card.id).status, "allowed_once");
  await all(id);
  assert.equal(said("card").at(-1), "card answered");
});

test("Stop on a waiting message takes only that message; the other chat's answer goes on", async () => {
  chat("busy");
  chat("waits");
  fs.rmSync(go, { force: true });
  const running = await send("busy", "slow two");
  await until(() => C.isEngineBusy());
  const waiting = await send("waits", "not now");
  const gone = all(waiting);
  await stop("waits", waiting);
  assert.equal((await gone).at(-1).type, "dropped");
  assert.equal((await gone).at(-1).content, "not now");
  assert.deepEqual(said("waits"), []);
  assert.ok(C.isEngineBusy());
  fs.writeFileSync(go, "");
  await all(running);
  assert.deepEqual(said("busy"), ["slow two", "half whole"]);
  const run = { waiting: false };
  const [b, c] = [{ waiting: true }, { waiting: true }];
  assert.deepEqual(stopTargets([run, b, c]), [c]);
  assert.deepEqual(stopTargets([run]), [run]);
});

test("Stop ends a running answer and keeps the context of the chat", async () => {
  chat("ctx");
  await all(await send("ctx", "hello"));
  assert.equal(thread("ctx").hud.contextTokens, 4000);
  assert.equal(thread("ctx").hud.contextWindow, 200000);
  fs.rmSync(go, { force: true });
  const id = await send("ctx", "slow three");
  await readUntil(id, "delta");
  await stop("ctx", id);
  await all(id);
  assert.equal(said("ctx").at(-1), "half\n\n(stopped)");
  assert.equal(thread("ctx").hud.contextTokens, 4000);
});

test("a message that is sent again after a lost connection is saved and answered once", async () => {
  chat("twice");
  const id = await send("twice", "only once", "u-123456-abcdef");
  assert.equal(await send("twice", "only once", "u-123456-abcdef"), id);
  await all(id);
  assert.equal(await send("twice", "only once", id), id);
  assert.deepEqual(said("twice"), ["only once", "answer to only once"]);
});

test("deleting the chat stops its answer and frees the engine", async () => {
  chat("bin");
  fs.rmSync(go, { force: true });
  const id = await send("bin", "slow four");
  const events = all(id);
  await until(() => C.isEngineBusy());
  await personalRoute.POST(req("personal", { action: "chat.delete", id: "bin" }));
  assert.equal((await events).at(-1).type, "gone");
  await until(() => !C.isEngineBusy());
  assert.deepEqual(live.listRuns(), []);
  assert.equal(thread("bin"), undefined);
});

test("a digit picks an option while your own answer is empty", () => {
  const key = (more) => ({ key: "2", code: "Digit2", metaKey: false, altKey: false, ctrlKey: false, ...more });
  assert.equal(optionKey(key(), { own: true, value: "" }), 2);
  assert.equal(optionKey(key(), { own: true, value: "about " }), 0); // then it is text
  assert.equal(optionKey(key(), { own: false, value: "" }), 0); // another input
  assert.equal(optionKey(key({ metaKey: true }), { own: true, value: "about " }), 2);
  assert.equal(optionKey(key(), null), 2);
});

test("Stop right after Send leaves no bare (stopped): the words come back, or the answer says which model", async () => {
  chat("fast");
  const id = await send("fast", "never mind");
  const events = all(id);
  await stop("fast", id);
  const last = (await events).at(-1);
  if (last.type === "dropped") return assert.deepEqual(said("fast"), []);
  assert.equal(said("fast").at(-1), "(stopped)");
  assert.ok(thread("fast").messages.at(-1).route.model);
});
