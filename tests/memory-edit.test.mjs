import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-mem-"));
process.env.OPENHARNESS_DATA = dir;
const M = await import("../src/lib/memory.ts");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a fact is changed in place, everywhere it is remembered", async () => {
  await M.rememberFor("core", "eet graag kaas");
  await M.rememberFor("core", "woont in Zeist");
  await M.rememberFor("pip", "eet graag kaas");
  assert.equal(M.memoryEdit("eet graag kaas", "  eet graag\n drop "), true);
  const { core, bots } = M.memoryList();
  assert.deepEqual(core.slice(-2), ["eet graag drop", "woont in Zeist"]);
  assert.deepEqual(bots.pip, ["eet graag drop"]);
});
test("changing into a fact that is already there leaves one, and unknown or empty changes nothing", () => {
  M.memoryEdit("eet graag drop", "woont in Zeist");
  assert.equal(M.memoryList().core.filter((f) => f === "woont in Zeist").length, 1);
  const before = JSON.stringify(M.memoryList());
  assert.equal(M.memoryEdit("bestaat niet", "iets"), false);
  assert.equal(M.memoryEdit("woont in Zeist", "  "), false);
  assert.equal(M.memoryEdit("woont in Zeist", "_(leeg)_"), false); // would not be read back as a fact
  assert.equal(M.memoryEdit("woont in Zeist", "woont in Zeist"), true);
  assert.equal(JSON.stringify(M.memoryList()), before);
});
test("the oldest own facts of a bot that no longer fit in every prompt are named", async () => {
  for (let i = 0; i < 12; i++) await M.rememberFor("otto", `feit ${i} ${"x".repeat(120)}`);
  const { bots, late } = M.memoryList();
  const prompt = await M.memoryFor({ botIds: ["otto"], text: "", incognito: true });
  assert.ok(late.otto.length > 0);
  for (const f of bots.otto) assert.equal(prompt.includes(f), !late.otto.includes(f), f.slice(0, 8));
});
