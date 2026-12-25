import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, contextOf, modelGroups, toggleFavorite, tone, usable } from "../src/components/personal/picker.ts";

const conn = [{ id: "openai", name: "OpenAI", models: [{ id: "gpt-x", name: "GPT X" }] }, { id: "empty", name: "Empty", models: [] }];

test("models are grouped by company; a Claude-only chat gets Claude only", () => {
  assert.deepEqual(modelGroups(conn, ["f1"]).map((g) => g.id), ["claude", "api:openai", "free"]);
  assert.equal(modelGroups(conn, [])[1].models[0].id, "api:openai/gpt-x");
  assert.deepEqual(modelGroups(conn, ["f1"], true).map((g) => g.id), ["claude"]);
  assert.deepEqual(modelGroups(null, []).map((g) => g.id), ["claude"]);
});

test("a favourite that is not shown is never erased, and there are at most 5", () => {
  const raw = ["api:openai/gpt-x", "claude-opus-5-6"];
  assert.deepEqual(toggleFavorite(raw, "claude-haiku-5-5"), [...raw, "claude-haiku-5-5"]);
  assert.deepEqual(toggleFavorite(raw, "claude-opus-5-6"), ["api:openai/gpt-x"]);
  const full = ["a", "b", "c", "d", "e"];
  assert.equal(toggleFavorite(full, "f"), full);
});

test("the chip only falls back to Auto for a model the server would not use", () => {
  assert.equal(usable("api:openai/gpt-x", null, []), true); // still loading
  assert.equal(usable("api:openai/gpt-x", conn, []), true);
  assert.equal(usable("api:gone/x", conn, []), false);
  assert.equal(usable("api:openai/gpt-x", conn, [], true), false);
  assert.equal(usable("free:f1", conn, ["f1"]), true);
  assert.equal(usable("free:f1", conn, []), false);
  assert.equal(usable("claude-opus-5-6", conn, [], true), true);
});

test("context pill: blue, orange, red, against the chosen auto-compact size", () => {
  assert.deepEqual([tone(59), tone(60), tone(85)], ["var(--info)", "var(--warning)", "var(--danger)"]);
  assert.deepEqual(LIMITS.map((l) => l[1]), ["Auto", "1M", "500K", "400K", "300K"]);
  assert.deepEqual(contextOf({ contextTokens: 150000, contextWindow: 1000000 }, "300000"), { size: 300000, used: 50 });
  assert.equal(contextOf(undefined, "auto").used, null);
});

test("status and muted text stay AA on every surface, selected and hovered rows too", async () => {
  const { PALETTES, contrast, themeVars } = await import("../src/lib/palettes.ts");
  for (const [id, modes] of Object.entries(PALETTES))
    for (const [mode, p] of Object.entries(modes)) {
      const v = themeVars(p, mode);
      const reads = (fg, bg) => assert.ok(contrast(v[`--t-${fg}`], v[`--t-${bg}`]) >= 4.5, `${id} ${mode} ${fg} on ${bg}`);
      for (const bg of ["sheet", "frame", "pop", "soft", "sel", "hover"]) for (const fg of ["info", "success", "warning", "danger", "muted"]) reads(fg, bg);
      reads("muted", "track");
    }
});
