import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createStateStore } from "../src/lib/state-core.ts";

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-state-"));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "state.json");
  return { dir, file, store: createStateStore({ file, create: () => ({ n: 0, list: [] }), restore: (r) => r }) };
}

test("store: four processes writing at once lose nothing", async () => {
  const { file, store } = make();
  store.load();
  const code = `import { createStateStore } from ${JSON.stringify(new URL("../src/lib/state-core.ts", import.meta.url).href)};
    const s = createStateStore({ file: ${JSON.stringify(file)}, create: () => ({ n: 0, list: [] }), restore: (r) => r });
    for (let i = 0; i < 40; i++) s.update((d) => { d.n++; d.list.push(process.pid + "-" + i); });`;
  await Promise.all(Array.from({ length: 4 }, () => promisify(execFile)(process.execPath, ["--input-type=module", "-e", code])));
  const d = store.load();
  assert.equal(d.n, 160);
  assert.equal(new Set(d.list).size, 160);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("store: a change that fails is not saved, and the lock is free again", () => {
  const { store } = make();
  store.update((d) => void (d.n = 1));
  assert.throws(() => store.update((d) => { d.n = 2; throw new Error("no"); }), /no/);
  assert.throws(() => store.update(async (d) => { d.n = 3; }));
  assert.equal(store.load().n, 1);
  store.update((d) => void d.n++);
  assert.equal(store.load().n, 2);
});

test("store: a damaged file is kept aside, never silently lost", (t) => {
  const { dir, file, store } = make();
  t.mock.method(console, "error", () => {});
  fs.writeFileSync(file, "{ half");
  assert.equal(store.load().n, 0);
  const copy = fs.readdirSync(dir).find((f) => f.includes(".corrupt-"));
  assert.equal(fs.readFileSync(path.join(dir, copy), "utf8"), "{ half");
});
