import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { bringBack, dirExists, fileStatus, gitUnsafe, isDataless, readLocalText, scanProjects, slowFs, withTimeout } from "../src/lib/local-context.ts";

// An empty file has 0 blocks on disk, just like a file iCloud evicted, so it stands in for "dataless" here.
function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kompas-test-"));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

test("dataless check: 0 blocks means not on this Mac", () => {
  assert.equal(isDataless({ isFile: () => true, blocks: 0 }), true);
  assert.equal(isDataless({ isFile: () => true, blocks: 8 }), false);
  assert.equal(isDataless({ isFile: () => false, blocks: 0 }), false);
});

test("index: AGENTS.md folders, no archive, no dagboek, no node_modules", async () => {
  const root = tree({
    "persoonlijk/studio-nova/AGENTS.md": "# Studio de gebruiker\n",
    "persoonlijk/dagboek/AGENTS.md": "# geheim\n",
    "persoonlijk/node_modules/pkg/AGENTS.md": "x",
    "websites/klanten/nordika/AGENTS.md": "", // only in iCloud
    "archief/oud/AGENTS.md": "x",
    "los-project/AGENTS.md": "x",
    "geen-project/readme.md": "x",
  });
  const list = await scanProjects(root);
  const byName = Object.fromEntries(list.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(byName).sort(), ["los-project", "nordika", "studio-nova"]);
  assert.equal(byName["nordika"].group, "websites/klanten");
  assert.equal(byName["los-project"].group, "");
  assert.equal(byName["studio-nova"].agentsLocal, true);
  assert.equal(byName["nordika"].agentsLocal, false);
  assert.equal(byName["studio-nova"].path, path.join(root, "persoonlijk/studio-nova"));
});

test("index: a missing projects folder gives an empty list, no crash", async () => {
  assert.deepEqual(await scanProjects(path.join(os.tmpdir(), "bestaat-niet-kompas")), []);
  assert.equal(await dirExists(path.join(os.tmpdir(), "bestaat-niet-kompas")), false);
});

test("file status: iCloud-only files are blocked, a fully evicted folder is one rule", async () => {
  const root = tree({ "a.txt": "hallo", "leeg.txt": "", "src/x.js": "", "src/y.js": "", "node_modules/z.js": "" });
  const s = await fileStatus(root);
  assert.equal(s.total, 4);
  assert.equal(s.dataless, 3);
  assert.deepEqual(s.local, ["a.txt"]);
  assert.deepEqual(s.deny.sort(), [`Read(/${path.join(root, "leeg.txt")})`, `Read(/${path.join(root, "src")}/**)`].sort());

  const allGone = tree({ "x.md": "", "sub/y.md": "" });
  assert.deepEqual((await fileStatus(allGone)).deny, [`Read(/${allGone}/**)`]);
  assert.deepEqual((await fileStatus(path.join(allGone, "nee"))).deny, [`Read(/${path.join(allGone, "nee")}/**)`], "missing folder: block, don't wait");
});

test("read: only local files, capped, never the evicted ones", async () => {
  const root = tree({ "AGENTS.md": "# Regels\n" + "x".repeat(100), "leeg.md": "" });
  assert.equal(await readLocalText(path.join(root, "AGENTS.md"), 8), "# Regels");
  assert.equal(await readLocalText(path.join(root, "leeg.md")), null);
  assert.equal(await readLocalText(path.join(root, "bestaat-niet.md")), null);
  assert.equal(await readLocalText(root), null, "a folder is not a file");
});

test("git guard: on when anything is only in iCloud", async () => {
  const local = tree({ "a.txt": "hallo" });
  assert.equal(await gitUnsafe(local, await fileStatus(local)), false);
  const evicted = tree({ "a.txt": "hallo", ".git/HEAD": "" });
  assert.equal(await gitUnsafe(evicted, await fileStatus(evicted)), true, ".git/HEAD only in iCloud");
  assert.equal(await gitUnsafe(local, { total: 2, dataless: 1, local: [], deny: [], truncated: false }), true);
});

test("timeout: a call that never answers falls back instead of blocking", async () => {
  const t0 = Date.now();
  assert.equal(await withTimeout(new Promise(() => {}), 50, "terugval"), "terugval");
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(await withTimeout(Promise.reject(new Error("x")), 50, "terugval"), "terugval");
});

test("file status: away holds only .md files with 0 blocks", async (t) => {
  const root = tree({
    "local.md": "hallo",
    "evicted.md": "",
    "sub/note.md": "",
    "evicted.txt": "",
    "note.md.bak": "",
    ".obsidian/hidden.md": "",
  });
  fs.mkdirSync(path.join(root, "dir.md"));
  // Sparse files: a size but no blocks, like a note that is only in iCloud. An empty note is not "away".
  for (const f of ["evicted.md", "sub/note.md"]) fs.truncateSync(path.join(root, f), 100);
  fs.writeFileSync(path.join(root, "empty.md"), "");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const s = await fileStatus(root);
  assert.deepEqual(
    s.away.sort(),
    [path.join(root, "evicted.md"), path.join(root, "sub/note.md")].sort()
  );
});

test("bringBack: returns quickly for empty, missing and local files, and bounds waitMs", async (t) => {
  const root = tree({ "local.md": "hallo" });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ms = async (fn) => {
    const t0 = Date.now();
    await fn();
    return Date.now() - t0;
  };
  assert.ok((await ms(() => bringBack([]))) < 500, "empty list");
  assert.ok((await ms(() => bringBack([path.join(root, "missing.md")]))) < 2000, "missing file");
  assert.ok((await ms(() => bringBack([path.join(root, "local.md")]))) < 2000, "local file");

  const sparse = path.join(root, "sparse.md");
  fs.writeFileSync(sparse, "");
  fs.truncateSync(sparse, 65536);
  assert.ok((await ms(() => bringBack([sparse], 0))) < 500, "waitMs = 0");
  assert.ok((await ms(() => bringBack([sparse], 50))) < 2000, "waitMs bounds the poll loop");
});

test("a stuck folder holds one file thread, not all of them, and works again once it answers", async () => {
  let started = 0;
  let free;
  const hang = () => (started++, new Promise((r) => (free = r)));
  const all = await Promise.all([1, 2, 3, 4, 5].map(() => slowFs("x", hang, 20, "late", "t-stuck")));
  assert.deepEqual(all, Array(5).fill("late"));
  assert.equal(started, 1);
  assert.equal(await slowFs("x", async () => "fine", 20, "late", "t-other"), "fine");
  free();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await slowFs("x", async () => "back", 20, "late", "t-stuck"), "back");
  assert.equal(await slowFs("x", async () => { throw new Error("no"); }, 20, "fallback", "t-stuck"), "fallback");
});
