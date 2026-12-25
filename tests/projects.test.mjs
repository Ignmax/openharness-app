import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { listChanges } from "../src/lib/projects/changes.ts";
import { projectSlug, scanCodeProject } from "../src/lib/projects/code-fs-adapter.ts";
import { migrateState, SCHEMA_VERSION } from "../src/lib/projects/schema.ts";
import { features, sources, upstreamCheckedAt } from "../src/lib/projects/spec.ts";

function write(root, files) {
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
}
const link = (target, at) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at);
};

// realpath: the macOS tmpdir is itself a symlink.
function setup(t, files = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-projects-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, "app");
  const home = path.join(base, "home");
  const outside = path.join(base, "outside");
  for (const d of [dir, home, outside]) fs.mkdirSync(d);
  write(dir, files);
  const memory = path.join(home, ".claude/projects", projectSlug(dir), "memory");
  const scan = async () => {
    const r = await scanCodeProject(dir, { home });
    const by = Object.fromEntries(r.sources.map((s) => [path.relative(base, s.path), s]));
    return { ...r, by };
  };
  return { base, dir, home, outside, memory, scan };
}

const freeze = (v) => {
  if (v && typeof v === "object") Object.values(v).forEach(freeze);
  return Object.freeze(v);
};

test("migration: adds version, keeps unknown data, does not touch the input", () => {
  const raw = freeze({ threads: [{ id: "t1" }], mystery: { a: 1 } });
  const out = migrateState(raw);
  assert.deepEqual(out, { ...raw, schemaVersion: SCHEMA_VERSION });
  assert.equal("schemaVersion" in raw, false);
});

test("migration: moves legacy codeProjects into projects, keeps unmigrated copy, is idempotent", () => {
  const raw = freeze({
    schemaVersion: 99,
    projects: [{ id: "a", name: "Existing", icon: "star", color: 0, desc: "", instructions: "", bots: [], files: [], pinned: false, archived: false, updatedAt: 1 }],
    codeProjects: [
      { id: "a", dir: "/tmp/site", extra: true },
      { id: "code-recovered-1", dir: "relative", name: 7 },
      null,
      "junk",
    ],
  });
  const out = migrateState(raw);
  assert.equal(out.schemaVersion, 99, "a newer version is never lowered");
  assert.equal("codeProjects" in out, false);
  assert.equal(out.projects.length, 3);
  const [, a, b] = out.projects;
  assert.deepEqual([a.id, a.code, a.folder, a.name, a.archived], ["a-2", true, "/tmp/site", "site", false]);
  assert.deepEqual([b.id, b.code, b.folder, b.archived], ["code-recovered-1", true, undefined, true]);
  assert.ok(out.unmigrated && out.unmigrated.codeProjects);
  assert.deepEqual(migrateState(out), out);
});

test("migration: garbage never throws and is not thrown away", () => {
  for (const raw of [undefined, null, 5, "text", [1], true, { codeProjects: { x: 1 }, schemaVersion: "old" }]) {
    const out = migrateState(raw);
    assert.equal(out.schemaVersion, SCHEMA_VERSION);
    assert.equal("codeProjects" in out, false);
    assert.deepEqual(migrateState(out), out);
  }
  assert.deepEqual(migrateState([1]).unmigrated, [1]);
  assert.deepEqual(migrateState({ codeProjects: { x: 1 } }).unmigrated.codeProjects, { x: 1 });
});

test("changes: lists edited files since session start and hides private files", async (t) => {
  const p = setup(t);
  const since = Date.now() - 1000;
  write(p.dir, { "src/app.ts": "export const x = 2;\n", ".env": "SECRET=1\n", "Dagboek.md": "prive\n" });
  const r = await listChanges(p.dir, since, [{ path: path.join(p.dir, "src/app.ts"), before: "export const x = 1;\n", after: "export const x = 2;\n" }]);
  assert.deepEqual(r.files.map((f) => f.path), ["src/app.ts"]);
  assert.equal(r.files[0].status, "changed");
  assert.ok(r.files[0].diff.includes("-export const x = 1;") && r.files[0].diff.includes("+export const x = 2;"));
});

test("spec: unique ids, known statuses, nothing built for Code", () => {
  assert.equal(upstreamCheckedAt, "2026-12-23");
  assert.ok(sources.length);
  assert.equal(new Set(features.map((f) => f.id)).size, features.length);
  for (const f of features) {
    assert.ok(["parity", "adapted", "omitted", "planned"].includes(f.personal), f.id);
    assert.ok(["omitted", "planned"].includes(f.code), f.id);
  }
});

test("slug: every non-alphanumeric becomes a dash, too long gives null", () => {
  assert.equal(projectSlug("/Users/x/agent-app/.claude wt_1"), "-Users-x-agent-app--claude-wt-1");
  assert.equal(projectSlug("/" + "a".repeat(199)).length, 200);
  assert.equal(projectSlug("/" + "a".repeat(200)), null);
});

test("scan: reads every source, memory from the fake home, branch from HEAD", async (t) => {
  const p = setup(t, {
    "CLAUDE.md": "x".repeat(6000),
    ".claude/CLAUDE.md": "two",
    "CLAUDE.local.md": "local",
    ".claude/rules/a.md": "rule",
    ".claude/rules/skip.txt": "no",
    ".claude/skills/s/SKILL.md": "skill",
    ".git/HEAD": "ref: refs/heads/feature/x\n",
  });
  link("CLAUDE.md", path.join(p.dir, "AGENTS.md"));
  write(p.memory, { "MEMORY.md": "m".repeat(30_000) });
  const r = await p.scan();
  assert.equal(r.dir, p.dir);
  assert.equal(r.branch, "feature/x");
  assert.deepEqual(r.sources.map((s) => [s.kind, s.status]), [
    ["instructions", "ok"],
    ["instructions", "ok"],
    ["instructions", "ok"],
    ["local", "ok"],
    ["rule", "ok"],
    ["skill", "ok"],
    ["memory", "ok"],
  ]);
  assert.equal(r.by["app/AGENTS.md"].text.length, 6000, "in-project symlink, not cut at 4000");
  assert.equal(r.sources.at(-1).text.length, 25 * 1024);
});

test("scan: guarded names and links are blocked without text", async (t) => {
  const p = setup(t, { ".env": "SECRET=1", ".claude/rules/dagboek.md": "private" });
  link(".env", path.join(p.dir, "CLAUDE.md"));
  write(p.outside, { "Webmax/notes.md": "no", "o.md": "outside" });
  link(path.join(p.outside, "Webmax/notes.md"), path.join(p.dir, "AGENTS.md"));
  link(path.join(p.outside, "o.md"), path.join(p.dir, "CLAUDE.local.md"));
  link("nowhere.md", path.join(p.dir, ".claude/CLAUDE.md"));
  const r = await p.scan();
  assert.equal(r.sources.length, 5);
  for (const s of r.sources) assert.deepEqual([s.status, s.text], ["blocked", undefined], s.path);
});

test("scan: symlinked rules, skill and memory folders that escape are blocked", async (t) => {
  const p = setup(t);
  write(p.outside, { "rules/r.md": "no", "skill/SKILL.md": "no", "memory/MEMORY.md": "no" });
  link(path.join(p.outside, "rules"), path.join(p.dir, ".claude/rules"));
  link(path.join(p.outside, "skill"), path.join(p.dir, ".claude/skills/s"));
  link(path.join(p.outside, "memory"), p.memory);
  const r = await p.scan();
  assert.deepEqual(r.sources.map((s) => [s.kind, s.status, s.text]), [
    ["rule", "blocked", undefined],
    ["skill", "blocked", undefined],
    ["memory", "blocked", undefined],
  ]);
});

test("scan: a dangling rules link shows as blocked", async (t) => {
  const p = setup(t);
  link("nowhere", path.join(p.dir, ".claude/rules"));
  assert.deepEqual((await p.scan()).sources, [{ kind: "rule", path: path.join(p.dir, ".claude/rules"), status: "blocked" }]);
});

test("scan: blocked, missing and relative folders give an error", async (t) => {
  const p = setup(t);
  write(p.outside, { "Webmax/CLAUDE.md": "no", "file.txt": "x" });
  link(path.join(p.outside, "Webmax"), path.join(p.base, "alias"));
  fs.mkdirSync(path.join(p.base, "Dagboek"));
  const error = async (dir) => {
    const r = await scanCodeProject(dir, { home: p.home });
    assert.equal(r.sources, undefined, dir);
    return r.error;
  };
  for (const dir of [path.join(p.outside, "Webmax"), path.join(p.base, "alias"), path.join(p.base, "Dagboek")]) assert.match(await error(dir), /blocked/, dir);
  for (const dir of [path.join(p.base, "nope"), path.join(p.outside, "file.txt"), "app"]) assert.ok(await error(dir), dir);
});

test("scan: an empty (dataless) file is icloud; missing files are left out", async (t) => {
  const p = setup(t, { "CLAUDE.md": "" });
  const r = await p.scan();
  assert.equal(r.branch, null);
  assert.deepEqual(r.sources, [{ kind: "instructions", path: path.join(p.dir, "CLAUDE.md"), status: "icloud" }]);
});

test("scan: worktree branch through a relative gitdir, detached HEAD has none", async (t) => {
  const p = setup(t, { ".git": "gitdir: ../outside/worktrees/app\n" });
  write(p.outside, { "worktrees/app/HEAD": "ref: refs/heads/wt\n" });
  assert.equal((await p.scan()).branch, "wt");
  write(p.outside, { "worktrees/app/HEAD": "0123456789012345678901234567890123456789\n" });
  assert.equal((await p.scan()).branch, null);
});

test("migrateState: a bot that had the T3 Code connector goes on without it", () => {
  const bots = [{ id: "a", connectors: ["calendar", "t3"] }, { id: "b", connectors: [] }, { id: "c" }];
  assert.deepEqual(migrateState({ bots }).bots, [{ id: "a", connectors: ["calendar"] }, { id: "b", connectors: [] }, { id: "c" }]);
});
