import test from "node:test";
import assert from "node:assert/strict";
import { shortcut } from "../src/components/personal/shortcuts.ts";

const press = (key, code, more = {}) => shortcut({ key, code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...more });
test("the four shortcuts, and nothing that types or belongs to something else", () => {
  assert.equal(press("n", "KeyN"), "chat");
  assert.equal(press("b", "KeyB"), "nav");
  assert.equal(press("u", "KeyU"), "usage");
  assert.equal(press("∫", "KeyB", { altKey: true }), "rail"); // what macOS sends for Option + B
  assert.equal(press("N", "KeyN"), "chat"); // caps lock
  for (const [key, code] of [["k", "KeyK"], [",", "Comma"], ["1", "Digit1"], ["Enter", "Enter"], ["toString", ""]]) assert.equal(press(key, code), null);
  assert.equal(press("˜", "KeyN", { altKey: true }), null);
  assert.equal(press("n", "KeyN", { shiftKey: true }), null);
  assert.equal(press("b", "KeyB", { metaKey: false, ctrlKey: true }), null); // cursor back in a text field
  assert.equal(press("b", "KeyB", { metaKey: false }), null);
});
