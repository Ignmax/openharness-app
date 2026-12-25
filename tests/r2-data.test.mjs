// Round 2: state cache and search index (bottleneck 1 and 3), bugs 5, 6, 7 and 8.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const src = new URL("../src/", import.meta.url).pathname;
registerHooks({
  resolve(spec, ctx, next) {
    const base = spec.startsWith("@/") ? src + spec.slice(2) : spec.startsWith(".") && ctx.parentURL?.includes("/src/") ? new URL(spec, ctx.parentURL).pathname : null;
    const file = base && [base, `${base}.ts`, `${base}/index.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    return next(file ? pathToFileURL(file).href : spec, ctx);
  },
});

const data = fs.mkdtempSync(path.join(os.tmpdir(), "oh-r2d-"));
process.env.OPENHARNESS_DATA = data;
const STATE = path.join(data, "openmuse-state.json");
const INDEX = path.join(data, "memory", "index.db");
const M = await import("@/lib/memory");
const { loadState, updateState } = await import("@/lib/store");
const P = await import("@/lib/personal");
const { cardFor } = await import("@/lib/action-cards");
const { keepBefore, listChanges } = await import("@/lib/projects/changes");
test.after(() => fs.rmSync(data, { recursive: true, force: true }));

const say = (content) => ({ id: content, role: "user", content, timestamp: "" });
const chat = (id, ...texts) => ({ id, title: id, kind: "side", bots: ["moss"], updatedAt: "x", messages: texts.map(say) });
const add = (...chats) => updateState((s) => void s.threads.push(...chats));
const find = (text) => M.memoryFor({ botIds: ["moss"], text, threadId: "now" });

test("search works before the first saved fact, and needs two words that are not everyday ones", async () => {
  assert.ok(!fs.existsSync(path.join(data, "memory")));
  add(chat("shop", "The bicycle shop is called Fietsman"), chat("z", "kangaroo museum opens friday"));
  assert.match(await find("where was that bicycle shop"), /Fietsman/);
  assert.doesNotMatch(await find("what about the bicycle"), /Fietsman/); // one real word
  assert.doesNotMatch(await find("bicycle giraffe"), /Fietsman/); // two words, only one of them there
  assert.doesNotMatch(await find("wat is de kleur van die knop"), /Fietsman|kangaroo/);
});

test("a changed chat is indexed again, the others stay as they are", async () => {
  const rowid = () => {
    const db = new DatabaseSync(INDEX, { readOnly: true });
    try {
      return db.prepare("SELECT rowid FROM m WHERE thread = 'z'").get().rowid;
    } finally {
      db.close();
    }
  };
  const before = rowid();
  updateState((s) => void s.threads.find((t) => t.id === "shop").messages.push(say("Fietsman closes on monday evenings")));
  assert.match(await find("monday evenings"), /closes on monday/);
  assert.equal(rowid(), before);
});

test("the text of a deleted chat leaves the index file", async () => {
  add(chat("gone", "zyzzyvaquartz password reminder"));
  assert.match(await find("zyzzyvaquartz reminder"), /zyzzyvaquartz/);
  updateState((s) => void (s.threads = s.threads.filter((t) => t.id !== "gone")));
  assert.ok(!fs.existsSync(INDEX));
  assert.match(await find("kangaroo museum"), /friday/); // and it is built again
  assert.ok(!fs.readFileSync(INDEX).includes("zyzzyvaquartz"));
});

test("state cache: every reader gets its own copy and sees what another writer saved", () => {
  const one = loadState();
  one.threads.length = 0;
  assert.ok(loadState().threads.length);
  assert.throws(() => updateState((s) => {
    s.threads.length = 0;
    throw new Error("no");
  }));
  assert.ok(loadState().threads.length);
  const raw = JSON.parse(fs.readFileSync(STATE, "utf8"));
  raw.threads[0].title = "written by another process";
  fs.writeFileSync(STATE, JSON.stringify(raw));
  assert.equal(loadState().threads[0].title, "written by another process");
  const kept = updateState((s) => s.threads[0]);
  kept.title = "changed after the save";
  assert.equal(loadState().threads[0].title, "written by another process");
});

test("removing a bot or a project takes the cards of its private chats along", () => {
  for (const [action, thread] of [
    [{ action: "bot.delete", id: "moss" }, { bots: ["moss"] }],
    [{ action: "project.delete", id: "p" }, { projectId: "p", bots: ["pip"] }],
  ]) {
    const d = {
      bots: [{ id: "moss", connectors: [] }, { id: "pip", connectors: [] }],
      projects: [{ id: "p", bots: [], files: [] }],
      threads: [{ id: "secret", incognito: true, messages: [], ...thread }],
      pendingApprovals: [{ id: "card", threadId: "secret" }],
      approvalsHistory: [{ id: "card" }],
    };
    P.applyPersonal(d, action, { now: 1, id: "1" });
    assert.deepEqual([d.threads.length, d.pendingApprovals.length, d.approvalsHistory.length], [0, 0, 0], action.action);
  }
});

test("a long command is on the card to its end, and a cut one says so first", () => {
  const long = `echo ${"a".repeat(3000)} && rm -rf x`;
  assert.equal(cardFor("Bash", { command: long }).rows.find((r) => r.label === "Command").value, long);
  const huge = cardFor("Bash", { command: "a".repeat(30_000) });
  assert.match(huge.rows[0].value, /cut: only the first 20000 of 30000/);
});

test("without git, an edit that had no card still shows as a diff, and a removed file as deleted", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-r2f-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (name) => path.join(dir, name);
  fs.writeFileSync(file("a.txt"), "one\n");
  fs.writeFileSync(file("gone.txt"), "bye\n");
  add(chat("code", "edit my files"));
  for (const name of ["a.txt", "gone.txt", "new.txt"]) keepBefore("code", file(name));
  fs.writeFileSync(file("a.txt"), "two\n");
  keepBefore("code", file("a.txt")); // the first version stays
  fs.writeFileSync(file("new.txt"), "hi\n");
  fs.rmSync(file("gone.txt"));
  const { files } = await listChanges(dir, 0, [], "code");
  const seen = Object.fromEntries(files.map((f) => [f.path, [f.status, ...f.diff.filter((l) => !l.startsWith("@"))]]));
  assert.deepEqual(seen, { "a.txt": ["changed", "-one", "+two"], "gone.txt": ["deleted", "-bye"], "new.txt": ["new", "+hi"] });
  updateState((s) => void (s.threads = s.threads.filter((x) => x.id !== "code")));
  assert.ok(!fs.existsSync(path.join(data, "before", "code")));
});

test("an index of the old kind is removed as a whole, with the deleted text in its free pages", async () => {
  fs.rmSync(INDEX, { force: true });
  const db = new DatabaseSync(INDEX);
  db.exec("CREATE TABLE meta (stamp TEXT); CREATE VIRTUAL TABLE m USING fts5(text, bots UNINDEXED, thread UNINDEXED)");
  db.prepare("INSERT INTO m VALUES (?, '', '')").run("qqoldsecretmarker ".repeat(500));
  db.exec("DELETE FROM m");
  db.close();
  assert.ok(fs.readFileSync(INDEX).includes("qqoldsecretmarker"));
  await find("kangaroo museum");
  assert.ok(!fs.readFileSync(INDEX).includes("qqoldsecretmarker"));
});
