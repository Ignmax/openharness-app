import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as P from "../src/lib/personal.ts";
import { aiChecks } from "../src/lib/setup.ts";
import { slimState } from "../src/lib/slim.ts";

const fresh = () => {
  const d = { bots: structuredClone(P.DEFAULT_BOTS), projects: [], me: { ...P.DEFAULT_ME }, threads: [], pendingApprovals: [], approvalsHistory: [] };
  P.ensureHomes(d);
  let n = 0;
  return { d, act: (a, custom) => P.applyPersonal(d, a, { now: ++n, id: `x${n}`, custom }) };
};

test("a deleted bot comes back with its chats, groups and projects", () => {
  const { d, act } = fresh();
  d.threads.find((t) => t.id === "bot-pip").messages.push({ id: "m", role: "user", content: "secret words" });
  const p = act({ action: "project.create", name: "Exam", bots: ["pip"] });
  const own = act({ action: "chat.create", bots: ["pip"], projectId: p });
  const group = act({ action: "chat.create", bots: ["pip", "otto"], title: "Study" });
  act({ action: "chat.create", bots: ["pip"], incognito: true });
  act({ action: "bot.delete", id: "pip" });
  assert.deepEqual(d.deletedBots[0].threads.map((t) => t.id), ["bot-pip", own], "a private chat never waits in the bin");
  assert.ok(!JSON.stringify(slimState({ ...d })).includes('"content"'), "the browser gets no messages from the bin");
  assert.equal(act({ action: "bot.restore", id: "pip" }), "bot-pip");
  assert.equal(d.deletedBots.length, 0);
  assert.equal(d.threads.find((t) => t.id === "bot-pip").messages.length, 1);
  assert.deepEqual(d.threads.find((t) => t.id === group).bots.sort(), ["otto", "pip"]);
  assert.deepEqual(d.projects[0].bots, ["pip"]);
  assert.equal(new Set(d.threads.map((t) => t.id)).size, d.threads.length);
});

test("both bots of a group deleted, put back in the same order", () => {
  const { d, act } = fresh();
  const group = act({ action: "chat.create", bots: ["pip", "otto"], title: "Study" });
  for (const id of ["pip", "otto"]) act({ action: "bot.delete", id });
  act({ action: "bot.restore", id: "pip" });
  assert.ok(!d.threads.some((t) => t.id === group));
  act({ action: "bot.restore", id: "otto" });
  assert.deepEqual(d.threads.find((t) => t.id === group).bots.sort(), ["otto", "pip"]);
});

test("what was removed in the meantime does not come back with the bot", () => {
  const { d, act } = fresh();
  d.bots[1].connectors = ["calendar", "cx_gone"];
  const p = act({ action: "project.create", name: "Exam", bots: ["pip"] });
  act({ action: "chat.create", bots: ["pip"], projectId: p });
  act({ action: "bot.delete", id: "pip" });
  act({ action: "project.delete", id: p });
  act({ action: "bot.restore", id: "pip" }, []);
  assert.deepEqual(d.bots.at(-1).connectors, ["calendar"]);
  assert.ok(!d.threads.some((t) => t.projectId));
});

test("deleted for good is gone, and a full list says no", () => {
  const { d, act } = fresh();
  act({ action: "bot.delete", id: "pip" });
  while (d.bots.length < P.MAX_BOTS) act({ action: "bot.create" });
  assert.throws(() => act({ action: "bot.restore", id: "pip" }), /at most/);
  assert.equal(d.deletedBots.length, 1, "it stays in the bin");
  act({ action: "bot.purge", id: "pip" });
  assert.equal(d.deletedBots.length, 0);
  assert.throws(() => act({ action: "bot.restore", id: "pip" }));
  assert.equal(act({ action: "bot.setup" }), "bot-setup", "help opens also with the most bots");
});

test("the setup bot: once, deletable, and back with its chat", () => {
  const { d, act } = fresh();
  act({ action: "bot.setup" });
  act({ action: "bot.setup" });
  assert.equal(d.bots.filter((b) => b.id === P.SETUP_ID).length, 1);
  d.threads.find((t) => t.id === "bot-setup").messages.push({ id: "m", role: "user", content: "hi" });
  act({ action: "bot.delete", id: P.SETUP_ID });
  act({ action: "bot.setup" });
  assert.equal(d.threads.find((t) => t.id === "bot-setup").messages.length, 1);
  assert.equal(P.SETUP_BOT.connectors.length, 0);
});

test("the checks: missing, found, connected, and signed out", () => {
  const conn = (id, ok) => ({ id, name: id, ok });
  const none = aiChecks({ connected: [], claude: conn("claude", false), found: [] });
  assert.equal(none.missing.length, 6);
  assert.deepEqual([none.linked.length, none.ready], [0, false]);
  const some = aiChecks({ connected: [conn("codex-cli", true), conn("groq", null)], claude: conn("claude", false), found: [{ id: "claude" }, { id: "codex" }, { id: "ollama" }] });
  assert.deepEqual(some.linked.map((c) => c.id), ["claude", "codex-cli", "groq"]);
  assert.deepEqual(some.found.map((f) => f.id), ["ollama"]);
  assert.deepEqual(some.missing.map((m) => m.id), ["gemini", "opencode", "lmstudio"]);
  assert.equal(some.ready, true);
  assert.equal(aiChecks({ connected: [], claude: conn("claude", false), found: [{ id: "claude" }] }).ready, false);
});
