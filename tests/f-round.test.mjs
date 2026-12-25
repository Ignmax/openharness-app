import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BACKDROPS, backdropColor, cleanBackdrop } from "../src/lib/backdrop.ts";
import { PRESETS, starters } from "../src/lib/bot-presets.ts";
import { parsePrefs } from "../src/lib/palettes.ts";
import { migrateState, SCHEMA_VERSION } from "../src/lib/projects/schema.ts";
import { cleanLook, fromNumbers } from "../src/components/bots/shapes.ts";
import { openPanel, PANEL_PARTS, showPaws } from "../src/components/personal/bot-panel.ts";

test("F1: every entry opens the right menu", () => {
  for (const e of ["sitter", "hello", "message", "shortcut", "settings"]) assert.deepEqual(openPanel(null, e, "a"), { bot: "a", kind: "brain" }, e);
  for (const e of ["pill", "new-bot"]) assert.deepEqual(openPanel(null, e, "a"), { bot: "a", kind: "looks" }, e);
});

test("F1: the same entry closes, another entry or bot switches", () => {
  const brain = openPanel(null, "sitter", "a");
  assert.equal(openPanel(brain, "sitter", "a"), null);
  assert.deepEqual(openPanel(brain, "pill", "a"), { bot: "a", kind: "looks" });
  assert.deepEqual(openPanel(brain, "sitter", "b"), { bot: "b", kind: "brain" });
});

test("F1: the two menus share nothing, also in the code that draws them", () => {
  assert.deepEqual(PANEL_PARTS.brain.filter((x) => PANEL_PARTS.looks.includes(x)), []);
  const src = readFileSync(new URL("../src/components/personal/Rail.tsx", import.meta.url), "utf8");
  const part = (name) => src.slice(src.indexOf(`function ${name}(`)).split(/\n}\n/)[0];
  const [brain, looks] = [part("Brain"), part("Looks")];
  assert.ok(brain.length > 200 && looks.length > 200);
  assert.doesNotMatch(brain, /<Look |BotMaker|ConnectorId|chat\.delete|bot\.delete/);
  assert.doesNotMatch(looks, /Personality|Remembers|label="Rules"|ModelPicker/);
  assert.match(looks, /<Look /);
});

test("F2: paws only on the chat bar, only with fur, only while on", () => {
  const fur = { style: "fur", hands: true };
  assert.equal(showPaws(fur, true), true);
  assert.equal(showPaws(fur, false), false);
  assert.equal(showPaws({ style: "fur", hands: false }, true), false);
  assert.equal(showPaws({ style: "glass", hands: true }, true), false);
});

test("F2: fur has paws unless they were turned off; glossy never has them", () => {
  const look = { shape: "cat", color: "blue", eyes: "round" };
  assert.equal(cleanLook({ ...look, style: "fur" }).hands, true);
  assert.equal(cleanLook({ ...look, style: "fur", hands: false }).hands, false);
  assert.equal(cleanLook({ ...look, style: "glass", hands: true }).hands, false);
  assert.equal(cleanLook({ ...look, style: "fur" }).style, "fur");
  assert.equal(fromNumbers(1, 2).hands, true);
  for (const p of PRESETS) if (p.look?.style === "glass") assert.equal(p.look.hands, false, p.name);
});

test("schema 2: an Auto nobody chose no longer hides the model of the bot", () => {
  const auto = { model: "auto", effort: "auto" };
  const own = { model: "claude-opus-5-6", effort: "high" };
  const chat = (id, bots, pick) => ({ id, title: id, bots, messages: [], pick });
  const old = () => ({
    bots: [{ id: "a", name: "A", connectors: [], pick: own }, { id: "b", name: "B", connectors: [] }],
    threads: [chat("1", ["a"], auto), chat("2", ["b"], auto), chat("3", ["a", "b"], auto), chat("4", ["a"], own)],
  });
  const picks = (s) => { const r = migrateState(s); return (r.state ?? r).threads.map((t) => t.pick); };
  assert.deepEqual(picks({ ...old(), schemaVersion: 1 }), [undefined, auto, auto, own]);
  assert.deepEqual(picks({ ...old(), schemaVersion: SCHEMA_VERSION }), [auto, auto, auto, own], "an Auto chosen after this version stays");
});

test("U3: background colour is checked and can be off", () => {
  for (const [id] of BACKDROPS) assert.equal(cleanBackdrop(id), id);
  assert.equal(cleanBackdrop("#a1B2c3"), "#a1B2c3");
  for (const bad of [undefined, 3, "red", "#fff", "url(x)", "#a1b2c3;}"]) assert.equal(cleanBackdrop(bad), "blue");
  assert.equal(backdropColor("plain", "#111111"), null);
  assert.equal(backdropColor("bot", "#111111"), "#111111");
  assert.match(backdropColor("bot", undefined), /^#[0-9A-F]{6}$/i);
  const p = parsePrefs('{"bg":"mint","bgMotion":false}', []);
  assert.deepEqual([p.bg, p.bgMotion, parsePrefs("{}", []).bg, parsePrefs("{}", []).bgMotion], ["mint", false, "blue", true]);
});

test("a new chat has at most three suggestions for every bot", () => {
  for (const job of [...PRESETS.map((p) => p.job), "", "Something else"]) {
    assert.equal(starters(job).length, 3, job);
    assert.equal(new Set(starters(job)).size, 3, job);
  }
});
