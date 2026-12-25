import test from "node:test";
import assert from "node:assert/strict";
import { autoRoute, settle } from "../src/lib/auto-route.ts";
import { applyPersonal, ensureHomes } from "../src/lib/personal.ts";
import { DEFAULT_FAVORITES, MAX_FAVORITES, parseFavorites } from "../src/lib/models.ts";

const go = (kind, text, connectors = []) => {
  const r = autoRoute({ kind, text, connectors });
  const words = r.reason.split(" ").length;
  assert.ok(words >= 2 && words <= 4, `reason "${r.reason}"`);
  return `${r.model} ${r.effort}`;
};

test("auto: every row of the table", () => {
  const S = "claude-sonnet-5-6", O = "claude-opus-5-6 high", B = "claude-opus-5-5 medium";
  for (const [kind, text, connectors, want] of [
    ["personal", "Wat staat er morgen in mijn agenda?", ["calendar"], `${S} low`],
    ["personal", "Hoe laat is het in Tokio?", [], `${S} low`],
    ["personal", "Leg uit hoe fotosynthese werkt", [], `${S} medium`],
    ["personal", "Zoek mijn verslag", ["drive"], `${S} medium`],
    ["personal", "x ".repeat(200), [], `${S} medium`],
    ["personal", "Bedenk namen voor mijn kat", [], B],
    ["code", "Maak de footer wat kleiner", [], `${S} medium`],
    ["code", "Refactor de opslag", [], O],
    ["code", "Bouw een 3D hero", [], O],
    ["code", "Maak deze hero precies zoals de screenshot", [], O],
    ["code", "Brainstorm over de hero", [], B],
    ["personal", "gebruik Opus hiervoor", [], O],
  ]) assert.equal(go(kind, text, connectors), want, text);
});

test("auto: same input, same choice", () => {
  assert.equal(new Set(Array.from({ length: 20 }, () => go("code", "fix de knop"))).size, 1);
});

test("settle: inside a conversation only up, after an hour or a new one free again", () => {
  const low = autoRoute({ kind: "personal", text: "hoi", connectors: [] });
  const high = autoRoute({ kind: "code", text: "refactor alles", connectors: [] });
  assert.equal(settle(low, { ...high, at: 1000 }, 2000).model, high.model);
  assert.equal(settle(low, { ...high, at: 1000 }, 2000).reason, "same topic");
  assert.equal(settle(high, { ...low, at: 1000 }, 2000).model, high.model);
  assert.equal(settle(low, { ...high, at: 0 }, 3_600_001).model, low.model);
  assert.equal(settle(low, undefined, 1).model, low.model);
  assert.equal(settle(low, { model: "opus", effort: "high", reason: "", at: 1 }, 2).model, low.model); // a name from an old state file
});

test("pick and mode are kept per chat, and only known values get in", () => {
  const d = { bots: [{ id: "moss", name: "Moss", shape: 0, color: 0, job: "", connectors: [] }], projects: [], me: {}, threads: [] };
  ensureHomes(d);
  const save = (a) => applyPersonal(d, { action: "chat.save", id: "bot-moss", ...a }, { now: 1, id: "1" });
  save({ pick: { model: "claude-opus-5-6" }, mode: "acceptEdits" });
  assert.deepEqual(d.threads[0].pick, { model: "claude-opus-5-6", effort: "auto" });
  save({ pick: { model: "gpt-9", effort: "max" }, mode: "god" });
  assert.deepEqual(d.threads[0].pick, { model: "claude-opus-5-6", effort: "auto" });
  assert.equal(d.threads[0].mode, "acceptEdits");
  const id = applyPersonal(d, { action: "chat.create", bots: ["moss"], pick: { model: "auto", effort: "low" } }, { now: 1, id: "2" });
  assert.equal(d.threads.find((t) => t.id === id).pick.effort, "low");
  assert.equal(d.threads.find((t) => t.id === id).mode, undefined);
});

test("favourites: at most five, no unknown or double ones", () => {
  assert.deepEqual(parseFavorites(["claude-opus-5-6", "claude-opus-5-6", "auto", "nope", 3]), ["claude-opus-5-6"]);
  assert.equal(parseFavorites(Array.from({ length: 9 }, (_, i) => `free:m${i}`)).length, MAX_FAVORITES);
  assert.deepEqual(parseFavorites(undefined), DEFAULT_FAVORITES);
});
