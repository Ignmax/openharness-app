import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createKeyStore } from "../src/lib/provider-keys.ts";
import { createUsageStore, monthKey } from "../src/lib/provider-usage.ts";
import { withFileLock } from "../src/lib/state-core.ts";

const lib = (f) => JSON.stringify(new URL(`../src/lib/${f}`, import.meta.url).href);
const run = (code) => promisify(execFile)(process.execPath, ["--no-warnings", "--input-type=module", "-e", code]);
function dir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "oh-data-"));
  test.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test("keys and usage: two processes writing at once lose nothing", async () => {
  const d = dir();
  const keys = path.join(d, "keys.json");
  const usage = path.join(d, "usage.json");
  const code = (who) => `import { createKeyStore } from ${lib("provider-keys.ts")}; import { createUsageStore } from ${lib("provider-usage.ts")};
    const k = createKeyStore(${JSON.stringify(keys)}), u = createUsageStore(${JSON.stringify(usage)});
    for (let i = 0; i < 40; i++) { k.set("p${who}-" + i, "test-key-0000-" + i); u.record("shared", 1, 2, 0.5); }`;
  await Promise.all([run(code("a")), run(code("b"))]);
  assert.equal(createKeyStore(keys).listHints().length, 80);
  assert.deepEqual(createUsageStore(usage).get("shared"), { in: 80, out: 160, cost: 40 });
  assert.equal(fs.statSync(keys).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(d).filter((f) => f.endsWith(".tmp")), []);
});

test("lock: a process that dies inside it blocks nobody", async () => {
  const file = path.join(dir(), "x.json");
  await assert.rejects(run(`import { withFileLock } from ${lib("state-core.ts")}; withFileLock(${JSON.stringify(file)}, () => process.kill(process.pid, "SIGKILL"));`));
  const t0 = Date.now();
  assert.equal(withFileLock(file, () => withFileLock(file, () => "free")), "free"); // also inside itself
  assert.ok(Date.now() - t0 < 500);
});

test("keys and usage: a damaged file is set aside, and its text is not logged", (t) => {
  const d = dir();
  const log = t.mock.method(console, "error", () => {});
  const file = path.join(d, "keys.json");
  fs.writeFileSync(file, '{"openai":{"key":"sk-half-a-real-one', { mode: 0o600 });
  const store = createKeyStore(file);
  store.set("groq", "test-key-0001");
  assert.deepEqual(store.listHints().map((h) => h.id), ["groq"]);
  const kept = fs.readdirSync(d).find((f) => f.includes(".corrupt-"));
  assert.match(fs.readFileSync(path.join(d, kept), "utf8"), /sk-half/);
  assert.ok(!JSON.stringify(log.mock.calls.map((c) => c.arguments)).includes("sk-half"));

  const usage = path.join(d, "usage.json");
  fs.writeFileSync(usage, "[]");
  createUsageStore(usage).record("groq", 5, 5, null);
  assert.ok(fs.readdirSync(d).some((f) => f.startsWith("usage.json.corrupt-")));
  assert.ok(JSON.parse(fs.readFileSync(usage, "utf8"))[monthKey()]);
});
