import test from "node:test";
import assert from "node:assert/strict";
import { fromRgb, hexToHsv, hsvToHex, parseHex } from "../src/lib/color.ts";
import { contrast, customPalette, themeVars } from "../src/lib/palettes.ts";

test("colour: hex -> hsv -> hex gives the same colour back", () => {
  for (let n = 0; n < 0xffffff; n += 40_503) {
    const hex = `#${n.toString(16).padStart(6, "0")}`;
    assert.equal(hsvToHex(hexToHsv(hex)), hex);
  }
  assert.deepEqual(hexToHsv("#ff0000"), { h: 0, s: 1, v: 1 });
  assert.equal(hsvToHex({ h: 360, s: 1, v: 1 }), "#ff0000");
});

test("colour: typed values", () => {
  assert.equal(parseHex(" ABC "), "#aabbcc");
  assert.equal(parseHex("#2563EB"), "#2563eb");
  for (const bad of ["", "#12", "blue", "#12345g"]) assert.equal(parseHex(bad), null);
  assert.equal(fromRgb([300, -4, NaN]), "#ff0000");
});

test("colour: any picked accent and background still reads (AA) in light and dark", () => {
  for (const accent of ["#ffff00", "#000000", "#ffffff", "#7f7f7f", "#00ff88", "#2563eb", "#2b0b7a"]) {
    for (const bg of ["#ffffff", "#000000", "#ff0000", "#808080"]) {
      for (const mode of ["light", "dark"]) {
        const v = themeVars(customPalette({ accent, light: bg, dark: bg }, mode), mode);
        for (const [fg, on] of [["ink", "sheet"], ["muted", "sheet"], ["muted", "frame"], ["act", "sheet"], ["on", "accent"], ["meInk", "me"], ["sendInk", "send"], ["danger", "pop"], ["warning", "pop"]]) {
          assert.ok(contrast(v[`--t-${fg}`], v[`--t-${on}`]) >= 4.5, `${fg} on ${on}, ${accent} ${bg} ${mode}`);
        }
        for (const fill of ["accent", "send", "act"]) assert.ok(contrast(v[`--t-${fill}`], v["--t-sheet"]) >= 3, `${fill} against the page, ${accent} ${bg} ${mode}`);
      }
    }
  }
});
