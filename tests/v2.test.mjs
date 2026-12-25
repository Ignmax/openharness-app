import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-v2-"));
process.env.OPENHARNESS_DATA = path.join(tmp, "data"); // set before the imports: the real data/ must never be touched
process.env.OPENMUSE_WORKSPACE_DIR = path.join(tmp, "workspace");
const P = await import("../src/lib/personal.ts");
const U = await import("../src/lib/ui-u2.ts");
const C = await import("../src/lib/canvas.ts");
const M = await import("../src/lib/memory.ts");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const chat = (id, more) => ({ id, title: id, bots: ["b"], messages: [], ...more });

test("All chats holds bot, group, loose and project chats, never a private one", () => {
  const all = [
    chat("home-new", { home: true }),
    chat("home-used", { home: true, count: 2, at: 5 }),
    chat("group", { home: true, bots: ["b", "c"], at: 4 }),
    chat("loose", { at: 3 }),
    chat("in-project", { projectId: "p", at: 2 }),
    chat("private", { incognito: true, at: 9 }),
    { id: "legacy", title: "x", messages: [] },
  ];
  assert.deepEqual(P.allChats(all).map((t) => t.id), ["home-used", "group", "loose", "in-project", "home-new"]);
});

test("an idea starts in its own project; without one Code asks and Personal opens a loose chat", () => {
  const shown = [{ id: "a" }, { id: "old", archived: true }];
  assert.equal(P.ideaTarget({ projectId: "a" }, shown, true), "a");
  for (const projectId of [undefined, "old", "gone"]) {
    assert.equal(P.ideaTarget({ projectId }, shown, true), "ask");
    assert.equal(P.ideaTarget({ projectId }, shown, false), undefined);
  }
});

test("deleting a chat twice is not an error", () => {
  const d = { bots: structuredClone(P.DEFAULT_BOTS), projects: [], me: { ...P.DEFAULT_ME }, threads: [chat("c", { incognito: true })], pendingApprovals: [] };
  const del = () => P.applyPersonal(d, { action: "chat.delete", id: "c" }, { now: 1, id: "x" });
  del();
  assert.equal(del(), "c");
  assert.equal(d.threads.length, 0);
});

test("a fact for one bot stays with that bot", async () => {
  M.addBotFact("moss", "likes green");
  assert.deepEqual(M.memoryList().bots, { moss: ["likes green"] });
  assert.deepEqual(M.memoryList().core, []);
  assert.match(await M.memoryFor({ botIds: ["moss"], text: "hi" }), /likes green/);
  assert.doesNotMatch(await M.memoryFor({ botIds: ["other"], text: "hi" }), /likes green/);
});

test("a cut fact says so", () => {
  const [f] = P.readFacts(P.addFact("", "a".repeat(400)));
  assert.equal(f.length, P.MAX_FACT);
  assert.ok(f.endsWith("…"));
});

test("saves run one after the other, also after a failure", async () => {
  const run = U.inOrder();
  const seen = [];
  const slow = run(async () => (await new Promise((r) => setTimeout(r, 20)), seen.push("note")));
  const bad = run(async () => Promise.reject(new Error("offline")));
  const fast = run(async () => seen.push("tone"));
  await slow;
  await assert.rejects(bad);
  await fast;
  assert.deepEqual(seen, ["note", "tone"]);
});

test("the title is not shown twice and form problems are English", () => {
  assert.equal(U.withoutTitle("# Plan\n\nText", "Plan"), "\nText");
  assert.equal(U.withoutTitle("# Other\nText", "Plan"), "# Other\nText");
  assert.equal(U.fieldProblem("Name", "  "), "Name is empty. Fill it in.");
});

test("canvas places survive saving and reading back, and the view a window left is kept", () => {
  const saved = C.cleanCanvas(JSON.parse(JSON.stringify({ pos: { "t:a": [100, 200], "i:b": [-40.4, 7] }, links: [["t:a", "i:b"]] })));
  assert.deepEqual(saved.pos, { "t:a": [100, 200], "i:b": [-40, 7] });
  assert.equal(saved.links.length, 1);
  assert.deepEqual(C.readView('{"x":5,"y":-3,"z":9}'), { x: 5, y: -3, z: C.ZOOM.max });
  for (const raw of [null, "nope", "{}", '{"x":1,"y":2,"z":"a"}']) assert.equal(C.readView(raw), null);
});

test("canvas places are still there after the state is written to disk and read again", async () => {
  const { createStateStore } = await import("../src/lib/state-core.ts");
  const open = () => createStateStore({ file: path.join(tmp, "canvas-state.json"), create: () => ({ projects: [{ id: "p", code: true }] }), restore: (raw) => raw });
  open().update((s) => void (s.projects[0].canvas = C.cleanCanvas({ pos: { "t:a": [100, 200] }, links: [] })));
  assert.deepEqual(C.cleanCanvas(open().load().projects[0].canvas).pos, { "t:a": [100, 200] });
});
