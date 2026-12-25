// A new user: no name yet, no AI connected, and bots that all want to be called the same.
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

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-first-")));
const login = path.join(home, "login"); // there: claude is logged in
fs.mkdirSync(path.join(home, ".local/bin"), { recursive: true });
fs.writeFileSync(
  path.join(home, ".local/bin/claude"),
  `#!${process.execPath}
if (process.argv.includes("auth")) { console.log(JSON.stringify({ loggedIn: require("fs").existsSync(${JSON.stringify(login)}) })); process.exit(0); }
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  if (JSON.parse(line).type === "user") console.log(JSON.stringify({ type: "result", subtype: "success", session_id: "11111111-1111-1111-1111-111111111111", result: "hello", is_error: false }));
});
`,
  { mode: 0o755 },
);
const realHome = process.env.HOME;
process.env.HOME = home;
process.env.OPENHARNESS_DATA = path.join(home, "data");

const { GET, POST } = await import("@/app/api/chat/route");
const C = await import("@/lib/claude");
const P = await import("@/lib/personal");
const { mentionedBots } = await import("@/lib/claude-stream");
const { loadState } = await import("@/lib/store");
test.after(() => {
  C.stopAllWarm();
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
});

const send = async (body) => {
  const res = await POST(new Request("http://127.0.0.1:3000/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  assert.equal(res.status, 200);
  const { messageId } = await res.json();
  await (await GET(new Request(`http://127.0.0.1:3000/api/chat?message=${messageId}`))).text();
  return loadState().threads.find((t) => t.id === body.threadId).messages;
};

test("without any AI the message is saved, the answer says what to do, and it works right after a login", async () => {
  const threadId = P.homeId(P.SETUP_ID);
  const [mine, answer, ...more] = await send({ threadId, content: "Hi there" });
  assert.deepEqual([mine.role, mine.content, more.length], ["user", "Hi there", 0]);
  assert.equal(answer.fail.code, "none");
  assert.match(answer.content, /^No AI is connected yet/);
  fs.writeFileSync(login, "");
  assert.deepEqual((await send({ threadId, retry: answer.id })).map((m) => m.content), ["Hi there", "hello"]);
});

test("a new user has no name, and a bot does not make one up", () => {
  assert.deepEqual([loadState().me.name, loadState().me.call], ["", ""]);
  assert.match(P.buildPersonalPrompt({ bots: [P.SETUP_BOT], me: P.DEFAULT_ME, facts: [], connectors: [] }), /persoonlijke bot van de gebruiker in/);
});

test("a bot name is used once", () => {
  const d = { bots: structuredClone(P.DEFAULT_BOTS), projects: [], me: { ...P.DEFAULT_ME }, threads: [], pendingApprovals: [] };
  P.ensureHomes(d);
  let n = 0;
  const act = (a) => P.applyPersonal(d, a, { now: ++n, id: `x${n}` });
  const name = (id) => d.bots.find((b) => P.homeId(b.id) === id).name;
  assert.throws(() => act({ action: "bot.create", name: "PIP" }), /already a bot called PIP/);
  assert.throws(() => act({ action: "bot.create", name: " Pip: " }), /already a bot/);
  assert.throws(() => act({ action: "bot.save", id: "moss", name: "pip" }), /already a bot/);
  act({ action: "bot.save", id: "pip", name: "pip", job: "Other" }); // its own name in other letters
  assert.deepEqual([act({ action: "bot.create" }), act({ action: "bot.create" })].map(name), ["New bot", "New bot 2"]);
  // Put back while its name was given away: it comes back under another one, with its chat.
  act({ action: "bot.delete", id: "pip" });
  act({ action: "bot.create", name: "Pip" });
  const back = act({ action: "bot.restore", id: "pip" });
  assert.deepEqual([name(back), d.threads.find((t) => t.id === back).title], ["pip 2", "pip 2"]);
  act({ action: "bot.create", name: P.SETUP_BOT.name });
  assert.equal(name(act({ action: "bot.setup" })), "Guide 2");
  // Two that already had one name can still be changed.
  d.bots[0].name = d.bots[1].name;
  act({ action: "bot.save", id: d.bots[0].id, name: d.bots[0].name, job: "Still works" });
  assert.equal(d.bots[0].job, "Still works");
});

test("the longest name wins in a mention", () => {
  const [a, b] = [{ name: "New bot" }, { name: "New bot 2" }];
  assert.deepEqual(mentionedBots("ask @new bot 2, please", [a, b]), [b]);
  assert.deepEqual(mentionedBots("@New bot and @New bot 2", [a, b]), [a, b]);
  assert.deepEqual(mentionedBots("@New bot 23", [a, b]), [a]);
  assert.deepEqual(mentionedBots("@anyone", [{ name: " " }]), []);
});
