import test from "node:test";
import assert from "node:assert/strict";
import { countOf, mergeThreads, previewOf, searchThreads, slimState, slimThread } from "../src/lib/slim.ts";
import { safeCard } from "../src/lib/action-cards.ts";

const msg = (id, content, role = "user") => ({ id, role, content, timestamp: "" });
const chat = (id, messages, more = {}) => ({ id, title: `Title ${id}`, kind: "side", updatedAt: "", messages, ...more });

test("the browser gets chats without messages, but with count and preview", () => {
  const full = chat("a", [msg("1", "hello"), msg("2", "**bold** answer " + "x".repeat(400), "assistant")]);
  const state = { threads: [full, chat("empty", [])], unmigrated: { old: "text" } };
  const out = slimState(state);
  assert.deepEqual(out.threads[0].messages, []);
  assert.equal(countOf(out.threads[0]), 2);
  assert.ok(previewOf(out.threads[0]).startsWith("bold answer") && previewOf(out.threads[0]).length <= 160);
  assert.equal(out.threads[1].count, undefined); // nothing to load
  assert.equal(out.unmigrated, undefined);
  assert.equal(full.messages.length, 2); // the stored state is not touched
  assert.ok(!JSON.stringify(out).includes("x".repeat(200)));
});

test("loaded messages stay while the chat is the same, and are marked when the server has more", () => {
  const server = chat("a", [msg("s1", "hi"), msg("s2", "yo", "assistant")]);
  const same = slimThread(server);
  const loaded = chat("a", [msg("tmp-1", "hi"), msg("stream-1", "yo", "assistant")], { rev: same.rev }); // the screen's own ids
  const [kept] = mergeThreads([loaded], [same]);
  assert.equal(kept.count, undefined);
  assert.equal(kept.messages, loaded.messages);
  const [stale] = mergeThreads([loaded], [slimThread(chat("a", [...server.messages, msg("s3", "new")]))]);
  assert.equal(stale.count, 3); // load again, the old ones stay on screen
  assert.equal(stale.messages, loaded.messages);
  const [streaming] = mergeThreads([loaded], [slimThread(chat("a", [msg("s9", "other")]))], () => true);
  assert.equal(streaming.messages, loaded.messages);
  assert.equal(streaming.count, undefined);
  const [waiting] = mergeThreads([chat("a", [msg("tmp-2", "wait")])], [chat("a", [])], () => false, (id) => id === "tmp-2");
  assert.equal(waiting.messages[0].id, "tmp-2");
});

test("search looks in every message, never in private chats or system lines", () => {
  const threads = [
    chat("old", [msg("1", "about a Zebrafish"), msg("2", "later")]),
    chat("private", [msg("3", "zebrafish secret")], { incognito: true }),
    chat("system", [msg("4", "zebrafish", "system")]),
  ];
  assert.deepEqual(searchThreads(threads, " zebraFISH "), ["old"]);
  assert.deepEqual(searchThreads(threads, "title sys"), ["system"]);
  assert.deepEqual(searchThreads(threads, "  "), []);
  assert.deepEqual(searchThreads(threads, "zebrafish about"), ["old"]); // words need not stand next to each other
  assert.deepEqual(searchThreads(threads, "zebrafish later"), []); // but belong to one message
});

test("a long command is shown to the last character on its approval card", () => {
  const command = `echo ${"a".repeat(3000)} && rm -rf ./end`;
  assert.equal(safeCard("Bash", { command }).rows.find((r) => r.label === "Command").value, command);
});
