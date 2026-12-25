import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Its own data folder, set before any module reads it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-e2-"));
process.env.OPENHARNESS_DATA = path.join(tmp, "data");
delete process.env.OPENMUSE_WORKSPACE_DIR;
const data = process.env.OPENHARNESS_DATA;
const old = path.join(data, "workspace");
fs.mkdirSync(old, { recursive: true });
fs.writeFileSync(path.join(old, "MEMORY.md"), "# MEMORY.md\n- de gebruiker likes green\n");
fs.writeFileSync(path.join(old, "SOUL.md"), `# SOUL.md\n- Be calm\n${"long soul text ".repeat(200)}\n`);

const M = await import("../src/lib/memory.ts");
const S = await import("../src/lib/skills.ts");
const T = await import("../src/lib/tasks.ts");
const C = await import("../src/lib/action-cards.ts");
const A = await import("../src/lib/app-actions.ts");
const P = await import("../src/lib/personal.ts");
const F = await import("../src/lib/projects/folders.ts");
const I = await import("../src/lib/projects/ideas.ts");
const B = await import("../src/lib/bot-presets.ts");

const say = (content, role = "user") => ({ id: content, role, content, timestamp: "" });
const writeState = (threads) => fs.writeFileSync(path.join(data, "openmuse-state.json"), JSON.stringify({ threads }));

test("memory starts from the old files, never writes them, and search skips incognito, other bots and itself", async () => {
  writeState([
    { id: "a", bots: ["moss"], messages: [say("The bicycle shop is called Fietsman")] },
    { id: "b", bots: ["moss"], incognito: true, messages: [say("secret bicycle plan")] },
    { id: "c", bots: ["pip"], messages: [say("pip bicycle note")] },
    { id: "d", bots: ["moss"], messages: [say("bicycle question right now")] },
  ]);
  await M.rememberFor("moss", "Trains on monday");
  const out = await M.memoryFor({ botIds: ["moss"], text: "which bicycle shop?", threadId: "d" });
  assert.match(out, /de gebruiker likes green[\s\S]*Trains on monday[\s\S]*Fietsman/);
  assert.doesNotMatch(out, /secret|pip bicycle|right now|- Be calm/);
  assert.deepEqual(M.memoryList().bots.moss.length, 1);
  assert.deepEqual(M.memoryList().core, ["de gebruiker likes green"]);
  assert.equal(fs.readFileSync(path.join(old, "MEMORY.md"), "utf8"), "# MEMORY.md\n- de gebruiker likes green\n");
  // A broken index is rebuilt; a removed fact is gone from the next answer.
  fs.writeFileSync(path.join(data, "memory", "index.db"), "not a database");
  // Remove means gone everywhere: core, the bot's copy, the "Onthoud" message and the index.
  await M.rememberFor("moss", M.memoryList().core[0]);
  writeState([{ id: "a", bots: ["moss"], messages: [say("Onthoud de gebruiker likes green"), say("The bicycle shop is called Fietsman")] }]);
  M.memoryRemove(M.memoryList().core[0]);
  const again = await M.memoryFor({ botIds: ["moss"], text: "bicycle shop likes green" }); // two words must match
  assert.match(again, /Fietsman/);
  assert.doesNotMatch(again, /likes green/);
  assert.doesNotMatch(await M.memoryFor({ botIds: ["moss"], text: "bicycle shop", incognito: true }), /Fietsman/);
});

test("skills: at most two by a fixed score, none for small talk, links out of the folder ignored", async () => {
  const root = path.join(tmp, "skills");
  const add = (dir, name, desc, at = root) => {
    fs.mkdirSync(path.join(at, dir), { recursive: true });
    fs.writeFileSync(path.join(at, dir, "SKILL.md"), `---\nname: ${name}\ndescription: >\n  ${desc}\n---\nBody of ${name}`);
  };
  add("firebase-hosting", "firebase-hosting", "Deploy a static website.");
  add("video", "video-editing", "Cut video clips.");
  add("auto-skill-router", "auto-skill-router", "firebase hosting deploy website");
  add("evil", "evil-firebase", "firebase hosting", path.join(tmp, "outside"));
  fs.symlinkSync(path.join(tmp, "outside", "evil"), path.join(root, "evil"));
  const got = await S.skillsFor({ text: "deploy my website with firebase hosting", kind: "code", connectors: [], roots: [root] });
  assert.deepEqual(got.names, ["firebase-hosting"]);
  assert.match(got.prompt, /Body of firebase-hosting/);
  assert.deepEqual((await S.skillsFor({ text: "hello, how are you?", kind: "personal", connectors: [], roots: [root] })).names, []);
});

test("tasks start off, run once after missed days, never two at once, and every run is logged", async () => {
  const d = { paused: false, tasks: [], log: [] };
  const now = new Date(2026, 11, 23, 14, 0).getTime();
  T.applyTask(d, { action: "create", title: "Brief", prompt: "p", botId: "moss", enabled: true, schedule: { kind: "daily", time: "08:00" } }, { now, id: "1" });
  assert.equal(d.tasks[0].enabled, false);
  T.applyTask(d, { action: "update", id: "t1", enabled: true }, { now, id: "" });
  assert.equal(T.due(d.tasks[0], now), false); // switched on at 14:00: 08:00 of today was not missed
  const later = new Date(2026, 11, 26, 9, 0).getTime();
  assert.equal(T.due(d.tasks[0], later), true);
  assert.equal(T.due({ ...d.tasks[0], last: { at: later, ok: true, threadId: "" } }, later), false);
  assert.throws(() => T.parseSchedule({ kind: "weekly", time: "08:00" }));

  T.taskStore.update((s) => Object.assign(s, { tasks: [d.tasks[0], { ...d.tasks[0], id: "t2" }] }));
  let inner;
  await T.runTask("t1", async () => {
    inner = await T.runTask("t2", async () => ({ ok: true, threadId: "x" }));
    return { ok: false, error: "No approval.", threadId: "th" };
  });
  assert.equal(inner, false);
  const s = T.taskStore.load();
  assert.deepEqual([s.log.length, s.log[0].ok, s.log[0].result, s.tasks[0].running], [1, false, "No approval.", undefined]);
  T.taskStore.update((x) => T.applyTask(x, { action: "stop" }, { now, id: "" }));
  let ran = 0;
  await T.tick(async () => (ran++, { ok: true, threadId: "" }), later);
  assert.equal(ran, 0);
});

test("cards read like text, keep every field and cap the diff", () => {
  const cal = C.cardFor("mcp__claude_ai_Google_Calendar__create_event", { summary: "Dentist", start: { dateTime: "2027-01-04T10:00:00" }, end: { dateTime: "2027-01-04T11:00:00" }, attendees: [{ email: "a@b.nl" }], sendUpdates: "all" });
  assert.equal(cal.kind, "calendar");
  assert.equal(cal.when.start, "2027-01-04T10:00:00");
  assert.deepEqual(cal.rows.map((r) => [r.label, r.value]), [["Event", "Dentist"], ["Guests", "a@b.nl"], ["Send updates", "all"]]);
  const edit = C.cardFor("Edit", { file_path: "/x/a.ts", old_string: "a".repeat(5000), new_string: "b" });
  assert.ok(edit.diff.before.length < 2100 && edit.diff.before.includes("shortened"));
  const env = C.cardFor("Write", { file_path: "/x/.env", content: "TOKEN=1" });
  assert.equal(env.diff, undefined);
  assert.ok(!JSON.stringify(env).includes("TOKEN=1"));
});

test("app actions: only the five settings, with a way back", () => {
  const prefs = { theme: "light", palette: "classic", custom: { accent: "#000000", light: "#FFFFFF", dark: "#111111" }, contrast: 100, motion: true, size: "m" };
  const { text, change } = A.takeAppActions('Done.\n```app\n{"mode":"dark","contrast":400,"size":"l","accent":"red"}\n```');
  assert.equal(text, "Done.");
  assert.deepEqual(change, { mode: "dark" });
  const out = A.applyAppChange(prefs, change);
  assert.equal(out.prefs.theme, "dark");
  assert.equal(out.undo, prefs);
  assert.equal(A.applyAppChange(prefs, { mode: "light" }), null);
});

test("project folders: real path inside home, never iCloud, hidden or outside", () => {
  const home = path.join(tmp, "home");
  for (const d of ["code/site", "Documents/x", ".ssh"]) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.symlinkSync(path.join(home, "Documents", "x"), path.join(home, "code", "sneaky"));
  assert.ok(F.checkFolder(path.join(home, "code/site"), home).endsWith("code/site"));
  for (const bad of ["Documents/x", "code/sneaky", ".ssh", ".", ".."]) assert.throws(() => F.checkFolder(path.join(home, bad), home), bad);
  const list = [{ id: "p1", name: "New site", code: true }];
  F.applyFolder(list, { action: "create", id: "p1", name: "New site" }, home);
  assert.ok(list[0].folder.endsWith("projects/New site"));
  assert.equal(F.runFolder(list[0], home).dir, list[0].folder);
  assert.throws(() => F.applyFolder([{ id: "p2", name: "x", code: true }], { action: "create", id: "p2", name: "../x" }, home));
  F.applyFolder(list, { action: "unlink", id: "p1" }, home);
  assert.equal(list[0].folder, undefined);
  assert.ok(fs.existsSync(path.join(home, "projects", "New site")));
});

test("ideas have a scope and link to an existing project; incognito chats are marked; presets are suggested", () => {
  const s = { ideas: [], projects: [{ id: "p1" }], codeProjects: [] };
  const id = I.applyIdea(s, { action: "create", title: "Idea", scope: "both" }, "1");
  I.applyIdea(s, { action: "link", id, projectId: "p1" }, "");
  assert.deepEqual([s.ideas[0].scope, s.ideas[0].projectId], ["both", "p1"]);
  assert.throws(() => I.applyIdea(s, { action: "link", id, projectId: "nope" }, ""));
  const d = { bots: structuredClone(P.DEFAULT_BOTS), projects: [], me: { ...P.DEFAULT_ME }, threads: [] };
  const made = P.applyPersonal(d, { action: "chat.create", bots: ["moss", "pip"], incognito: true }, { now: 1, id: "1" });
  assert.deepEqual([d.threads.find((t) => t.id === made).incognito, d.threads.find((t) => t.id === made).home], [true, undefined]);
  P.applyPersonal(d, { action: "bot.save", id: "moss", pick: { model: "nope" } }, { now: 1, id: "" });
  assert.equal(d.bots[0].pick, undefined);
  assert.equal(B.PRESETS.length, 6);
  assert.equal(B.suggestPersonality({ job: "Compare prices", connectors: [] }).tone, "direct");
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("a waiting approval carries a card, a blocked one does not", async () => {
  const { createApprovals } = await import("../src/lib/approval-core.ts");
  const state = { threads: [], pendingApprovals: [], approvalsHistory: [] };
  const made = [];
  const approvals = createApprovals({ load: () => state, update: (fn) => fn(state), blockReason: (name) => (name === "Bash" ? "no" : null), describe: () => ({ title: "t", detail: "" }), timeoutMs: 10 });
  const ask = (toolName, input) => approvals.ask({ threadId: "x", toolName, input, cwd: "/", signal: new AbortController().signal, onCreate: (a) => made.push(a), onSettle: () => {} });
  await ask("Edit", { file_path: "/x/a.ts", old_string: "a", new_string: "b" });
  await ask("Bash", { command: "ls" });
  assert.equal(made[0].card.diff.after, "b");
  assert.equal(made[1].card, undefined);
});

test("listSkills reads name and description only from real skill folders inside the root", (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "oh-skills-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "skills");
  const make = (dir, name) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: About ${name}.\n---\nbody`);
  };
  make(path.join(root, "b"), "beta");
  make(path.join(root, "a"), "alpha");
  make(path.join(base, "outside"), "leak");
  fs.symlinkSync(path.join(base, "outside"), path.join(root, "link"));
  fs.mkdirSync(path.join(root, "empty"));
  fs.writeFileSync(path.join(root, "note.md"), "no skill");
  assert.deepEqual(S.listSkills([root]), [
    { name: "alpha", description: "About alpha." },
    { name: "beta", description: "About beta." },
  ]);
});
