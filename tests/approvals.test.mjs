import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { checkCommand, describeTool, hardBlockReason, safeText } from "../src/lib/guard.ts";
import { createApprovals } from "../src/lib/approval-core.ts";

const HOME = os.homedir();
const CWD = "/tmp/kompas-proef/project";
const blocked = (tool, input, cwd = CWD) => hardBlockReason(tool, input, cwd);

test("guard: hard limits on file paths, also via ~, $HOME, .. and any case", () => {
  assert.equal(blocked("Read", { file_path: ".env" }), ".env file");
  assert.equal(blocked("Write", { file_path: "~/sites/x/.env.local" }), ".env file");
  assert.equal(blocked("Read", { file_path: "../../../Users/x/.ENV" }), ".env file");
  assert.equal(blocked("Read", { file_path: "$HOME/.ssh/config" }), "key folder");
  assert.equal(blocked("Read", { file_path: "certs/server.pem" }), "key or secret");
  assert.equal(blocked("Read", { file_path: "~/Downloads/id_ed25519" }), "key or secret");
  assert.equal(blocked("Read", { file_path: "gcloud/application_default_credentials.json" }), "key or secret");
  assert.equal(blocked("Read", { file_path: "~/Library/Keychains/login.keychain-db" }), "Keychain");
  assert.equal(blocked("Edit", { file_path: `${HOME}/Documents/Obsidian Vault/Projecten/Dagboek.md` }), "diary");
  assert.equal(blocked("Write", { file_path: "../../Webmax/index.html" }), "Webmax folder");
  assert.equal(blocked("Write", { file_path: "~/Desktop/projecten/websites/webmax" }), "Webmax folder");
  assert.equal(blocked("Glob", { pattern: "**/.env" }), ".env file");
  assert.equal(blocked("Grep", { pattern: "x", path: "~/.gnupg" }), "key folder");
});

test("guard: ordinary files pass (segments and basenames, not loose substrings)", () => {
  for (const p of ["/tmp/kompas-test.txt", "src/environment.ts", ".env.example", "docs/keyboard.md", "src/key-utils/index.ts", "dagboek-app/src/main.ts", "webmax-notes.md"]) {
    assert.equal(blocked("Write", { file_path: p }), null, p);
  }
  assert.equal(blocked("WebFetch", { url: "https://example.com/.env", prompt: "lees" }), null); // not a path field
  assert.equal(blocked("Write", null), null);
});

test("guard: a symlink into a blocked folder is caught, also for a new file", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kompas-guard-"));
  try {
    fs.mkdirSync(path.join(root, "Webmax"));
    fs.symlinkSync(path.join(root, "Webmax"), path.join(root, "link"));
    assert.equal(blocked("Write", { file_path: "link/nieuw.txt" }, root), "Webmax folder");
    assert.equal(checkCommand("cat link/nieuw.txt", root), "Webmax folder");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("guard: Bash commands, paths in any word and the security command", () => {
  assert.equal(blocked("Bash", { command: "cat ~/.env" }), ".env file");
  assert.equal(blocked("Bash", { command: "cd ../.. && cat .env" }), ".env file");
  assert.equal(blocked("Bash", { command: 'grep TOKEN "$HOME/site/.env.production"' }), ".env file");
  assert.equal(blocked("Bash", { command: "cat .e?v" }), ".env file");
  assert.equal(blocked("Bash", { command: "echo x > ~/.ssh/authorized_keys" }), "key folder");
  assert.equal(blocked("Bash", { command: "ls ~/Desktop/projecten/Webmax" }), "Webmax folder");
  assert.equal(blocked("Bash", { command: "cat 'Obsidian Vault/Projecten/Dagboek.md'" }), "diary");
  for (const cmd of ["security find-generic-password -s x", "sudo /usr/bin/security dump-keychain", 'bash -c "security list-keychains"', "ls; xcrun security x", "FOO=1 security x"]) {
    assert.equal(checkCommand(cmd, CWD), "Keychain (security command)", cmd);
  }
  for (const cmd of ["echo hoi > /tmp/kompas-test.txt", "ls -la", 'git commit -m "security fix"', "npm run build"]) {
    assert.equal(checkCommand(cmd, CWD), null, cmd);
  }
});

test("guard: private names with a space, in two steps, through a glob or from git", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oh-guard-"));
  try {
    fs.writeFileSync(path.join(root, "Dagboek.md"), "");
    for (const [cmd, why] of [
      ['cat "Klanten & Leads.md"', "client list"],
      ["cat Klanten\\ \\&\\ Leads.md", "client list"],
      ["cd .obsidian/plugins/x && cat data.json", "plugin settings"],
      ["cat Dag*", "diary"],
      ["cat ./*.md", "diary"],
      ["git show HEAD:.env", ".env file"],
    ]) assert.equal(checkCommand(cmd, root), why, cmd);
    assert.equal(checkCommand("cat *.txt", root), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("guard: tools that drive the screen are off by name, also without input", () => {
  for (const t of ["mcp__cu-mcp__click", "mcp__cu-mcp__batch", "mcp__computer-use__screenshot", "mcp__freefall__type", "computer_20250124"]) {
    for (const input of [{ x: 1 }, {}, null, undefined]) assert.equal(blocked(t, input), "desktop control", t);
  }
  for (const t of ["Bash", "mcp__context7__query-docs", "mcp__claude_ai_Google_Calendar__list_events"]) assert.equal(blocked(t, {}), null, t);
});

test("guard: card text is short and safe", () => {
  assert.equal(safeText("rm\u202e x\u0007"), "rm x");
  assert.equal(safeText("a".repeat(400)).length, 301);
  assert.equal(safeText(`${HOME}/x`), "~/x");
  assert.deepEqual(describeTool("Write", { file_path: "/tmp/kompas-test.txt", content: "geheim" }), { title: "Write file", detail: "/tmp/kompas-test.txt" });
  assert.equal(describeTool("Bash", { command: "ls" }).title, "Run command");
});

// Fake storage, like data/openmuse-state.json: every load is a fresh copy.
function setup({ timeoutMs = 60_000, blockReason = hardBlockReason, failAfter = Infinity } = {}) {
  let db = { threads: [{ id: "t1", messages: [] }], pendingApprovals: [], approvalsHistory: [] };
  const reg = createApprovals({
    load: () => structuredClone(db),
    update: (fn) => {
      if (failAfter-- <= 0) throw new Error("disk full");
      const s = structuredClone(db);
      const r = fn(s);
      db = s;
      return r;
    },
    blockReason: (...a) => blockReason(...a),
    describe: describeTool,
    timeoutMs,
  });
  const events = [];
  const ask = (input, signal = new AbortController().signal) =>
    reg.ask({
      threadId: "t1",
      toolName: "Write",
      input,
      cwd: CWD,
      signal,
      onCreate: (a, m) => events.push(["create", a.id, a.status, m.approvalId]),
      onSettle: (a) => events.push(["settle", a.id, a.status]),
    });
  return { reg, ask, events, db: () => db };
}
const WRITE = { file_path: "/tmp/kompas-test.txt", content: "hoi" };

test("cards: Approve lets the engine run the tool", async () => {
  const { reg, ask, events, db } = setup();
  const verdict = ask(WRITE);
  const id = events[0][1];
  assert.deepEqual(events[0], ["create", id, "pending", id]);
  assert.equal(db().threads[0].messages[0].approvalId, id); // the card stays in the thread
  assert.equal(reg.decide(id, true).live, true);
  assert.deepEqual(await verdict, { allow: true, message: "" });
  assert.equal(db().pendingApprovals[0].status, "allowed_once");
  assert.equal(db().approvalsHistory[0].policy, "Allowed");
});

test("cards: Deny denies, and a second click changes nothing", async () => {
  const { reg, ask, events, db } = setup();
  const verdict = ask(WRITE);
  const id = events[0][1];
  reg.decide(id, false);
  const v = await verdict;
  assert.equal(v.allow, false);
  assert.match(v.message, /geweigerd/);
  const again = reg.decide(id, true);
  assert.equal(again.live, false);
  assert.equal(db().pendingApprovals[0].status, "denied");
});

test("cards: a hard limit is refused without a card that can be approved", async () => {
  const { reg, ask, events } = setup();
  const v = await ask({ file_path: "~/.ssh/id_rsa", content: "x" });
  assert.equal(v.allow, false);
  assert.match(v.message, /harde grens/);
  assert.equal(events[0][2], "blocked");
  assert.equal(reg.decide(events[0][1], true).approval.status, "blocked");
});

test("cards: Goedkeuren cannot override a hard limit found at click time", async () => {
  let reason = null; // e.g. the path became a symlink into Webmax after the card was shown
  const { reg, ask, events, db } = setup({ blockReason: () => reason });
  const verdict = ask(WRITE);
  reason = "Webmax folder";
  const r = reg.decide(events[0][1], true);
  assert.equal(r.approval.status, "blocked");
  assert.equal((await verdict).allow, false);
  assert.equal(db().approvalsHistory[0].policy, "Denied");
});

test("cards: no answer in time counts as Weigeren", async () => {
  const { reg, ask, events } = setup({ timeoutMs: 20 });
  const v = await ask(WRITE);
  assert.equal(v.allow, false);
  assert.deepEqual(events.at(-1).slice(2), ["expired"]);
  assert.equal(reg.decide(events[0][1], true).live, false); // too late
});

test("cards: Stop expires an open card and the engine hears no", async () => {
  const { reg, ask, events, db } = setup();
  const ac = new AbortController();
  const verdict = ask(WRITE, ac.signal);
  ac.abort();
  const v = await verdict;
  assert.equal(v.allow, false);
  assert.match(v.message, /vervallen/);
  assert.equal(db().pendingApprovals[0].status, "expired");
  const late = reg.decide(events[0][1], true);
  assert.equal(late.live, false);
  assert.equal(late.approval.status, "expired");
});

test("cards: after a server restart old open cards show as expired", () => {
  const { reg, db } = setup();
  const s = db();
  s.pendingApprovals.push({ id: "appr-oud", threadId: "t1", toolName: "Write", toolkit: "kompas", title: "x", description: "", args: {}, status: "pending", createdAt: "" });
  // a new registry is what a restarted server has: nothing live
  const fresh = createApprovals({ load: () => structuredClone(s), update: (fn) => fn(s), blockReason: () => null, describe: describeTool, timeoutMs: 1000 });
  fresh.expireStale();
  assert.equal(s.pendingApprovals[0].status, "expired");
  assert.equal(fresh.decide("appr-oud", true).live, false);
  assert.equal(reg.decide("bestaat-niet", true), null);
});

test("cards: agenda writes read as Dutch actions and always name the guests", () => {
  const cal = (t) => `mcp__claude_ai_Google_Calendar__${t}`;
  const c = describeTool(cal("create_event"), { summary: "Kompas test", startTime: "2026-12-19T15:00:00", endTime: "2026-12-19T15:15:00", attendees: [{ email: "a@b.nl" }] });
  assert.equal(c.title, "Create event");
  assert.match(c.detail, /Kompas test · 2026-12-19T15:00:00 to 2026-12-19T15:15:00/);
  assert.match(c.detail, /guests get an email: a@b\.nl/);
  assert.equal(describeTool(cal("delete_event"), { eventId: "abc123" }).detail, "event abc123");
  assert.equal(describeTool(cal("delete_event"), {}).title, "Delete event");
  assert.match(describeTool(cal("respond_to_event"), { eventId: "e1", responseStatus: "accepted" }).detail, /accepted/);
  assert.match(describeTool(cal("list_events"), {}).title, /^Tool /, "reads never make a card, so they keep the generic label");
});

test("questions: the answers go back in the tool input, incomplete ones are refused, skipping denies", async () => {
  const input = { questions: [{ question: "Which day?", header: "Day", options: [{ label: "Mon" }, { label: "Tue" }], multiSelect: false }, { question: "Which time?", options: [] }] };
  const run = () => {
    const s = setup();
    const verdict = s.reg.ask({ threadId: "t1", toolName: "AskUserQuestion", input, cwd: CWD, signal: new AbortController().signal, onCreate: (a) => (s.card = a), onSettle: () => {} });
    return { ...s, verdict, id: s.db().pendingApprovals.at(-1)?.id };
  };
  const a = run();
  assert.deepEqual(a.db().pendingApprovals.at(-1).questions.map((q) => q.question), ["Which day?", "Which time?"]);
  assert.ok(a.reg.decide(a.id, true).error);
  assert.ok(a.reg.decide(a.id, true, { "Which day?": "Mon", "Which time?": "  " }).error);
  assert.equal(a.reg.decide(a.id, true, { "Which day?": "Mon", "Which time?": "after school", extra: "x" }).live, true);
  assert.deepEqual(await a.verdict, { allow: true, message: "", input: { ...input, answers: { "Which day?": "Mon", "Which time?": "after school" } } });
  const b = run();
  b.reg.decide(b.id, false);
  assert.equal((await b.verdict).allow, false);
  const c = setup();
  assert.equal((await c.reg.ask({ threadId: "t1", toolName: "AskUserQuestion", input: {}, cwd: CWD, signal: new AbortController().signal, onCreate: () => {}, onSettle: () => {} })).allow, false);
});

test("cards: an answer that cannot be saved refuses the tool instead of leaving the engine waiting", async () => {
  const s = setup({ failAfter: 1 });
  const verdict = s.ask(WRITE);
  await Promise.resolve();
  assert.equal(s.reg.decide(s.events[0][1], true).approval.status, "expired");
  assert.equal((await verdict).allow, false);
  await assert.rejects(setup({ failAfter: 0 }).ask(WRITE), /disk full/); // also a promise, never a sync throw
});

test("cards: background task approval with timeoutMs=null waits past default timeout until decided", async () => {
  const s = setup({ timeoutMs: 15 });
  const verdict = s.reg.ask({
    threadId: "t1",
    toolName: "Write",
    input: WRITE,
    cwd: CWD,
    signal: new AbortController().signal,
    timeoutMs: null,
    taskId: "t-daily",
    onCreate: (a) => s.events.push(["create", a.id]),
    onSettle: (a) => s.events.push(["settle", a.id, a.status]),
  });
  await new Promise((r) => setTimeout(r, 45));
  const id = s.events[0][1];
  const card = s.db().pendingApprovals.find((a) => a.id === id);
  assert.equal(card.status, "pending");
  assert.equal(card.taskId, "t-daily");
  assert.equal(s.reg.decide(id, true).live, true);
  assert.equal((await verdict).allow, true);
});
