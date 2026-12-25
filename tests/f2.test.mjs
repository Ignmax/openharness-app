import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-f2-"));
process.env.DATA_DIR = tmp;
process.env.OPENHARNESS_DATA_DIR = tmp;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("a private chat and its cards are gone after a restart, the rest stays", async () => {
  const { sweepPrivate } = await import("../src/lib/personal.ts");
  const d = {
    threads: [{ id: "a", incognito: true }, { id: "b" }],
    pendingApprovals: [{ id: "1", threadId: "a" }, { id: "2", threadId: "b" }],
    approvalsHistory: [{ id: "1" }, { id: "2" }],
  };
  sweepPrivate(d);
  assert.deepEqual(d, { threads: [{ id: "b" }], pendingApprovals: [{ id: "2", threadId: "b" }], approvalsHistory: [{ id: "2" }] });
});

test("an expired card of this run asks for de gebruiker, an older one or another chat does not", async () => {
  const { refusal, NEEDS_OK } = await import("../src/lib/tasks.ts");
  const card = (status, createdAt = "2", threadId = "t") => ({ status, createdAt, threadId });
  assert.equal(refusal([card("expired")], "t", "1"), NEEDS_OK);
  assert.equal(refusal([card("denied")], "t", "1"), "An approval was not given.");
  assert.equal(refusal([card("expired", "0"), card("expired", "2", "x"), card("allowed_once")], "t", "1"), null);
});

test("a look block stays hidden while it is still streaming", async () => {
  const { takeAppActions } = await import("../src/lib/app-actions.ts");
  assert.deepEqual(takeAppActions('Done.\n```app\n{"mode":'), { text: "Done.", change: {} });
});

test("a private chat hands its earlier messages to a new process", async () => {
  const { replayText } = await import("../src/lib/claude-stream.ts");
  assert.equal(replayText([]), "");
  assert.match(replayText([{ role: "user", content: "kleur groen" }, { role: "assistant", content: "ok" }]), /de gebruiker: kleur groen\nJij: ok/);
});

test("deleting a private chat takes its cards, and a fresh start replays nothing older", async () => {
  const { applyPersonal } = await import("../src/lib/personal.ts");
  const { replayText } = await import("../src/lib/claude-stream.ts");
  const d = { bots: [], threads: [{ id: "a", incognito: true, bots: ["m"], messages: [] }, { id: "c", incognito: true, bots: ["m"], messages: [] }], pendingApprovals: [{ id: "1", threadId: "a" }], approvalsHistory: [{ id: "1" }] };
  applyPersonal(d, { action: "chat.delete", id: "a" }, { now: 1, id: "x" });
  assert.deepEqual([d.threads.map((t) => t.id), d.pendingApprovals, d.approvalsHistory], [["c"], [], []]);
  assert.equal(replayText([{ role: "user", content: "oud" }, { role: "system", content: "New topic" }]), "");
});
