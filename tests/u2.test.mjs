import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../src/lib/personal.ts";
import { diffLines, greeting, readable, saveLater, splitBlocks, whenText } from "../src/lib/ui-u2.ts";

const fresh = () => {
  const d = { bots: structuredClone(P.DEFAULT_BOTS), projects: [], me: { ...P.DEFAULT_ME }, threads: [] };
  P.ensureHomes(d);
  let n = 0;
  return { d, act: (a) => P.applyPersonal(d, a, { now: 1, id: `x${n++}` }) };
};
const prompt = (bot) => P.buildPersonalPrompt({ bots: [bot], me: P.DEFAULT_ME, facts: [], connectors: [] });

test("a note is added after the tone, capped, and no note changes nothing", () => {
  const { d, act } = fresh();
  const id = d.bots[0].id;
  const before = prompt(d.bots[0]);
  act({ action: "bot.save", id, note: "   " });
  assert.equal(prompt(d.bots[0]), before);
  act({ action: "bot.save", id, note: ` Zeg vaker hoi. ${"a".repeat(400)}` });
  assert.equal(d.bots[0].note.length, 300);
  assert.ok(prompt(d.bots[0]).includes(`${P.TONES.calm.prompt} Zeg vaker hoi.`));
});

test("saving a name or job does not give a bot a drawn look", () => {
  const { d, act } = fresh();
  const id = d.bots[0].id;
  act({ action: "bot.save", id, name: "Other", job: "x" });
  assert.equal(d.bots[0].look, undefined);
  act({ action: "bot.save", id, look: { style: "glass", shape: "nope", color: "red;x" } });
  assert.deepEqual(d.bots[0].look, { style: "glass", shape: "block", color: "green", eyes: "long", hands: false });
});

test("Code projects and their sessions stay out of Personal", () => {
  const { d, act } = fresh();
  const bot = d.bots[0].id;
  const code = act({ action: "project.create", name: "Site", code: true });
  const plain = act({ action: "project.create", name: "Trip", code: "true" });
  const session = act({ action: "chat.create", bots: [bot], projectId: code, title: "s" });
  const chat = act({ action: "chat.create", bots: [bot], projectId: plain, title: "c" });
  assert.equal(d.projects[1].code, undefined);
  const ids = (c) => P.inMode(d.threads, d.projects, c).map((t) => t.id);
  assert.deepEqual(ids(true), [session]);
  assert.ok(ids(false).includes(chat) && !ids(false).includes(session));
});

test("blocks are cut at blank lines, never inside code, lists or tables", () => {
  const text = "Intro\n\n```js\na\n\nb\n```\n\n- one\n\n- two\n\nEnd";
  assert.deepEqual(splitBlocks(text), ["Intro\n", "```js\na\n\nb\n```\n\n- one\n\n- two\n", "End"]);
  assert.equal(splitBlocks(text).join("\n"), text);
  assert.equal(splitBlocks(`${text} more`)[0], "Intro\n");
});

test("a burst of changes is saved once, on flush, and only when it really changed", () => {
  const saved = [];
  const later = saveLater((v) => saved.push(v), "a", 10_000);
  later.put("b");
  later.put("c");
  later.flush();
  later.put("c");
  later.flush();
  assert.deepEqual(saved, ["c"]);
});

test("greeting follows the time of day, and tool input is never shown as JSON", () => {
  assert.deepEqual([4, 9, 14, 21].map(greeting), ["Good evening", "Good morning", "Good afternoon", "Good evening"]);
  assert.equal(readable('{"to":["a@b.c"],"body":{"text":"hi"}}'), "to: a@b.c\nbody: text: hi");
  assert.equal(readable('{"cut":"…'), '{"cut":"…');
});

test("a calendar time and a change are readable on the card", () => {
  assert.equal(whenText({ start: "2026-03-01", allDay: true }), "Sun, 1 March 2026");
  assert.equal(whenText({ start: "soon" }), "soon");
  assert.deepEqual(diffLines("a", "b\nc"), ["- a", "+ b", "+ c"]);
});

test("bot pick saves valid model/effort and incognito chats delete cleanly", () => {
  const { d, act } = fresh();
  const botId = d.bots[0].id;
  act({ action: "bot.save", id: botId, pick: { model: "claude-opus-5-6", effort: "high" } });
  assert.deepEqual(d.bots[0].pick, { model: "claude-opus-5-6", effort: "high" });
  const id = act({ action: "chat.create", bots: [botId], incognito: true, title: "Private chat" });
  const t = d.threads.find((x) => x.id === id);
  assert.equal(t.incognito, true);
  assert.equal(t.home, undefined);
  act({ action: "chat.delete", id });
  assert.equal(d.threads.some((x) => x.id === id), false);
});
