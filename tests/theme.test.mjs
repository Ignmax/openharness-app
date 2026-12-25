import test from "node:test";
import assert from "node:assert/strict";
import { contrast, contrastFailures, customVars, isHex, readPref, themeVars, DEFAULT_PREF, STATES } from "../src/lib/theme.ts";

test("contrast: known WCAG values", () => {
  assert.equal(contrast("#000000", "#FFFFFF").toFixed(1), "21.0");
  assert.equal(contrast("#777777", "#FFFFFF").toFixed(2), "4.48");
});

test("airy, slate and custom: full state scales, every text pair >= 4.5:1", () => {
  for (const id of ["airy", "slate", "custom"]) {
    const v = themeVars({ id, custom: DEFAULT_PREF.custom });
    // Real hex values: contrast() on anything else is NaN and would pass unseen.
    for (const s of STATES) {
      for (const step of ["lightest", "lighter", "default", "darker", "darkest"]) assert.ok(isHex(v[`${s}-${step}`]), `${id} ${s}-${step}`);
      assert.equal(v[s], v[`${s}-default`], `${id} ${s}`);
    }
    assert.deepEqual(contrastFailures(v), [], id);
  }
});

test("custom: contrast holds for hard inputs (light, dark, mid, neon)", () => {
  const cases = [
    { accent: "#FFFF00", bg: "#FFFFFF" }, // yellow on white
    { accent: "#000080", bg: "#000000" }, // navy on black
    { accent: "#808080", bg: "#7A7A7A" }, // grey on mid grey
    { accent: "#00FF66", bg: "#101418" },
    { accent: "#C2683F", bg: "#F3EEE6" },
    { accent: "#3366FF", bg: "#4A4A4A" },
  ];
  for (const c of cases) assert.deepEqual(contrastFailures(customVars({ ...c, pattern: "none" })), [], JSON.stringify(c));
});

test("readPref: bad input falls back", () => {
  assert.deepEqual(readPref("not json"), DEFAULT_PREF);
  assert.deepEqual(readPref(JSON.stringify({ id: "neon" })), DEFAULT_PREF);
  const p = readPref(JSON.stringify({ id: "custom", custom: { accent: "red", bg: "#112233", pattern: "x" } }));
  assert.equal(p.custom.bg, "#112233");
  assert.equal(p.custom.accent, DEFAULT_PREF.custom.accent);
  assert.equal(p.custom.pattern, DEFAULT_PREF.custom.pattern);
});

test("custom: clouds on a dark background stay a faint haze (<= 10% white, inside the checked range)", () => {
  const v = customVars({ accent: "#00FF66", bg: "#101418", pattern: "clouds" });
  const alpha = Number(/,\s*([\d.]+)\)$/.exec(v["--cloud"])[1]);
  assert.ok(alpha <= 0.1, v["--cloud"]);
  assert.deepEqual(contrastFailures(v), []);
  assert.equal(customVars({ accent: "#C2683F", bg: "#F3EEE6", pattern: "clouds" })["--cloud"], "rgba(255, 255, 255, 0.95)");
});
