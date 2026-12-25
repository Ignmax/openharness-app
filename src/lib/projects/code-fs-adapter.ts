// Read-only view of a local Code project folder. Never writes, never runs git.
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkPath } from "../guard.ts";
import { dirExists, isDataless, readLocalText, slowFs } from "../local-context.ts";
import { tr } from "../i18n.ts";

export type SourceKind = "instructions" | "local" | "rule" | "skill" | "memory";
export interface ProjectSource {
  kind: SourceKind;
  path: string;
  status: "ok" | "icloud" | "blocked";
  text?: string;
}
export type CodeScan = { dir: string; branch: string | null; sources: ProjectSource[] } | { error: string };

// Relative to the project folder; one "*" per pattern. A new upstream convention is one line here.
const SOURCES: { kind: SourceKind; path: string }[] = [
  { kind: "instructions", path: "CLAUDE.md" },
  { kind: "instructions", path: ".claude/CLAUDE.md" },
  { kind: "instructions", path: "AGENTS.md" },
  { kind: "local", path: "CLAUDE.local.md" },
  { kind: "rule", path: ".claude/rules/*.md" },
  { kind: "skill", path: ".claude/skills/*/SKILL.md" },
];
// shortcut: one 25 KB cap for every source (the upstream MEMORY.md limit, without its 200 lines); raise per kind if files get cut.
const MAX_BYTES = 25 * 1024;

// Above 200 characters upstream adds a hash we do not know, so there is no slug.
export function projectSlug(dir: string): string | null {
  const slug = dir.replace(/[^a-zA-Z0-9]/g, "-");
  return slug.length > 200 ? null : slug;
}

const lstat = (p: string) => slowFs(p, () => fs.lstat(p), 1000, null);
const realpath = (p: string) => slowFs<string | null>(p, () => fs.realpath(p), 1000, null);
const inside = (p: string, root: string) => p === root || p.startsWith(root + path.sep);

// The resolved path, or null when it is guarded, dangling or leaves `root`.
async function contained(p: string, root: string): Promise<string | null> {
  if (checkPath(p, root)) return null;
  const real = await realpath(p);
  return real && inside(real, root) ? real : null;
}

async function readSource(kind: SourceKind, file: string, root: string): Promise<ProjectSource | null> {
  if (!(await lstat(file))) return null;
  const real = await contained(file, root);
  if (!real) return { kind, path: file, status: "blocked" };
  const st = await slowFs(real, () => fs.stat(real), 1000, null);
  if (st && !st.isFile()) return null;
  // A read that fails or times out is reported like an evicted file.
  const text = st && !isDataless(st) ? await readLocalText(real, MAX_BYTES) : null;
  return text === null ? { kind, path: file, status: "icloud" } : { kind, path: file, status: "ok", text };
}

async function expand(kind: SourceKind, pattern: string, root: string): Promise<ProjectSource[]> {
  const [head, tail] = pattern.split("*");
  if (tail === undefined) {
    const one = await readSource(kind, path.join(root, pattern), root);
    return one ? [one] : [];
  }
  const base = path.join(root, head.slice(0, -1)); // no trailing slash: lstat would follow a link
  if (!(await lstat(base))) return [];
  const real = await contained(base, root);
  if (!real) return [{ kind, path: base, status: "blocked" }];
  const entries = await slowFs<Dirent[]>(real, () => fs.readdir(real, { withFileTypes: true }), 1500, []);
  const perFolder = tail.startsWith("/");
  const names = entries.filter((e) => (perFolder ? e.isDirectory() || e.isSymbolicLink() : e.name.endsWith(tail))).map((e) => e.name);
  const found: ProjectSource[] = [];
  for (const name of names.sort()) {
    const source = await readSource(kind, path.join(base, perFolder ? name + tail : name), root);
    if (source) found.push(source);
  }
  return found;
}

// In a worktree .git is a file that points outside the project, so only the guard applies here.
async function readBranch(dir: string): Promise<string | null> {
  const read = async (p: string) => {
    if (checkPath(p, dir)) return null;
    const real = await realpath(p);
    return real ? readLocalText(real, 1000) : null;
  };
  const dotGit = path.join(dir, ".git");
  const pointer = /^gitdir: (.+)$/m.exec((await read(dotGit)) ?? "")?.[1].trim();
  const head = await read(path.join(pointer ? path.resolve(dir, pointer) : dotGit, "HEAD"));
  return /^ref: refs\/heads\/(.+)$/m.exec(head ?? "")?.[1].trim() ?? null;
}

export async function scanCodeProject(dir: string, { home = os.homedir() }: { home?: string } = {}): Promise<CodeScan> {
  if (!path.isAbsolute(dir)) return { error: tr("The project folder must be an absolute path.") };
  const blocked = checkPath(dir, "/");
  if (blocked) return { error: tr("This folder is blocked ({blocked}).", { blocked }) };
  const root = await realpath(dir);
  if (!root || !(await dirExists(root))) return { error: tr("Folder not found.") };

  const sources: ProjectSource[] = [];
  for (const s of SOURCES) sources.push(...(await expand(s.kind, s.path, root)));

  const slug = projectSlug(root);
  const realHome = await realpath(home);
  if (slug && realHome) {
    // Resolve ~/.claude but not the memory folder itself, so a symlinked memory/ cannot approve its own target.
    const claude = (await realpath(path.join(realHome, ".claude"))) ?? path.join(realHome, ".claude");
    const memory = path.join(claude, "projects", slug, "memory");
    const source = await readSource("memory", path.join(memory, "MEMORY.md"), memory);
    if (source) sources.push(source);
  }
  return { dir: root, branch: await readBranch(root), sources };
}
