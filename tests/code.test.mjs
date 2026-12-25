import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { listChanges } from "../src/lib/projects/changes.ts";
import { applyFolder, runFolder } from "../src/lib/projects/folders.ts";
import { migrateState } from "../src/lib/projects/schema.ts";
import { applyPersonal } from "../src/lib/personal.ts";

// realpath: the macOS tmpdir is itself a symlink.
function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-code-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const put = (root, rel, body) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body);
};

test("one list: old code projects move over with their id, once, and nothing is lost", () => {
  const raw = { projects: [{ id: "c1", name: "Trip" }], codeProjects: [{ id: "c1", name: "Site", dir: "/Users/x/projects/site" }, null] };
  const out = migrateState(raw);
  assert.equal("codeProjects" in out, false);
  assert.deepEqual(out.projects.map((p) => [p.id, p.code, p.folder]), [["c1", undefined, undefined], ["c1-2", true, "/Users/x/projects/site"]]);
  assert.deepEqual(out.unmigrated.codeProjects, raw.codeProjects);
  assert.deepEqual(migrateState(out), out);
});

test("folder: only a Code project, only through applyFolder, checked again at every run", (t) => {
  const home = temp(t);
  for (const d of ["site", "Documents/x"]) fs.mkdirSync(path.join(home, d), { recursive: true });
  const projects = [{ id: "a", name: "Site", code: true }, { id: "b", name: "Other", code: true }, { id: "p", name: "Trip" }];
  const link = (id, dir) => applyFolder(projects, { action: "link", id, dir: path.join(home, dir) }, home);
  assert.throws(() => link("p", "site"), /Code project/);
  assert.throws(() => link("a", "Documents/x"), /iCloud/);
  link("a", "site");
  assert.throws(() => link("b", "site"), /already uses/);
  assert.deepEqual(runFolder(projects[0], home), { dir: path.join(home, "site") });
  // swapped for a link into iCloud afterwards
  fs.rmdirSync(path.join(home, "site"));
  fs.symlinkSync(path.join(home, "Documents/x"), path.join(home, "site"));
  assert.ok(runFolder(projects[0], home).error);
  applyFolder(projects, { action: "unlink", id: "a" }, home);
  assert.equal(runFolder(projects[0], home), null);
  const d = { bots: [], projects, me: {}, threads: [] };
  applyPersonal(d, { action: "project.save", id: "a", folder: "/etc" }, { now: 1, id: "1" });
  assert.equal(projects[0].folder, undefined);
});

test("changes with git: since the session, new and edited, never private or ignored", async (t) => {
  const dir = temp(t);
  const git = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "ignore" });
  git("init", "-q");
  put(dir, "a.txt", "one\n");
  put(dir, "gone.txt", "bye\n");
  put(dir, ".gitignore", "out.log\n");
  git("add", "-A");
  git("commit", "-qm", "x");
  await new Promise((r) => setTimeout(r, 30));
  const since = Date.now() - 10;
  put(dir, "a.txt", "two\n");
  put(dir, "sub/new.txt", "hi\n");
  put(dir, ".env", "SECRET=1\n");
  put(dir, "out.log", "noise\n");
  put(dir, "big.txt", "x".repeat(300_000));
  put(dir, "long.txt", "l\n".repeat(900));
  fs.symlinkSync("/etc/hosts", path.join(dir, "hosts"));
  fs.rmSync(path.join(dir, "gone.txt"));
  const { files } = await listChanges(dir, since);
  const by = Object.fromEntries(files.map((f) => [f.path, f]));
  assert.deepEqual(Object.keys(by).sort(), ["a.txt", "big.txt", "gone.txt", "long.txt", "sub/new.txt"]);
  assert.deepEqual(by["a.txt"].diff.slice(1), ["-one", "+two"]);
  assert.deepEqual([by["sub/new.txt"].status, by["gone.txt"].status], ["new", "deleted"]);
  assert.deepEqual([by["big.txt"].diff, by["long.txt"].diff.length], [[], 400]);
});

test("changes without git: the approved edit gives the diff, else the file as it is now", async (t) => {
  const dir = temp(t);
  put(dir, "a.txt", "two\n");
  put(dir, "b.txt", "other\n");
  const { files } = await listChanges(dir, 0, [{ path: path.join(dir, "a.txt"), before: "one", after: "two" }]);
  assert.deepEqual(files[0].diff, ["-one", "+two"]);
  assert.ok(files[1].note);
});
