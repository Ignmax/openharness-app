import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DEFAULT_UI, PALETTES, contrast, mix, paletteFor, parsePrefs, themeVars } from "../src/lib/palettes.ts";
import { applyAppChange } from "../src/lib/app-actions.ts";
import { UI_BOOT } from "../src/lib/ui-boot.ts";

const THEMES = [...Object.keys(PALETTES), "custom"];
const MODES = ["light", "dark"];
const custom = { accent: "#0B7A75", light: "#F7FAF9", dark: "#14201F" };
const vars = (id, mode, boost, own) => themeVars(paletteFor(id, custom, mode, own), mode, boost, !!own);

test("no own accent: every theme gives the same variables as before accentHex existed", () => {
  for (const own of [undefined, null]) {
    const all = THEMES.flatMap((id) => MODES.flatMap((m) => [100, 150].map((b) => vars(id, m, b, own))));
    assert.equal(createHash("sha256").update(JSON.stringify(all)).digest("hex"), "6f8fe6e5feef99050da7109fa8d526a04ca5be2d729f6c220c60c2cc5c43c455");
  }
});

test("own accent: AA on every theme, mode and contrast, and no variable appears or lingers", () => {
  assert.ok(UI_BOOT.includes("/^--t-[a-zA-Z]+$/"));
  for (const own of ["#FFFFFF", "#FFF59D", "#000000", "#0A0A2A", "#FF0000", "#00FF00", "#0000FF", "#FFFF00", "#FF00FF", "#2563eb", "#808080"])
    for (const id of THEMES)
      for (const mode of MODES)
        for (const boost of [100, 150]) {
          const v = vars(id, mode, boost, own);
          const at = `${own} ${id} ${mode} ${boost}`;
          assert.deepEqual(Object.keys(v), Object.keys(vars(id, mode, boost)), at);
          for (const [k, hex] of Object.entries(v)) assert.ok(/^--t-[a-zA-Z]+$/.test(k) && /^#[0-9A-F]{6}$/i.test(hex), `${at} ${k} ${hex}`);
          for (const [fg, bg] of [["on", "accent"], ["sendInk", "send"], ["meInk", "me"]]) assert.ok(contrast(v[`--t-${fg}`], v[`--t-${bg}`]) >= 4.5, `${at} ${fg}/${bg}`);
          // --t-accent only paints fills and rings; --t-act is the accent as text, link and icon.
          assert.ok(contrast(v["--t-accent"], v["--t-sheet"]) >= 3, `${at} accent/sheet`);
          const soft = mix(v["--t-sheet"], v["--t-accent"], 0.14);
          for (const bg of [...["sheet", "frame", "pop", "sel", "soft", "hover"].map((k) => v[`--t-${k}`]), soft]) assert.ok(contrast(v["--t-act"], bg) >= 4.5, `${at} act on ${bg}`);
        }
});

test("own accent: a colour that already reads is left alone", () => {
  for (const mode of MODES) {
    const p = paletteFor("classic", custom, mode, "#2563EB");
    assert.deepEqual([p.accent, p.send, p.on], ["#2563EB", "#2563EB", "#FFFFFF"], mode);
  }
});

test("saved prefs: accentHex, invalid values and the old numeric accent", () => {
  assert.equal(parsePrefs('{"accentHex":"#b4470f"}', []).accentHex, "#b4470f");
  for (const bad of ['"red"', '"#FFF"', "3", "null", '{"a":1}']) assert.equal(parsePrefs(`{"accentHex":${bad}}`, []).accentHex, null, bad);
  const old = parsePrefs('{"accent":1}', ["#111111", "#0B7A75"]);
  assert.deepEqual([old.palette, old.custom.accent, old.accentHex], ["custom", "#0B7A75", null]);
  assert.deepEqual(parsePrefs(null, []), DEFAULT_UI);
  assert.deepEqual(parsePrefs("{broken", []), DEFAULT_UI);
});

test("a bot's accent shows over an own accent, and Undo brings it back", () => {
  const prefs = { ...DEFAULT_UI, palette: "custom", accentHex: "#B8296B" };
  const r = applyAppChange(prefs, { accent: prefs.custom.accent });
  assert.equal(r.prefs.accentHex, null);
  assert.equal(r.undo.accentHex, "#B8296B");
  assert.match(r.notice, /accent/);
});
