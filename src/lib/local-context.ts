// Local files without hanging on iCloud. This process only does readdir and stat; file contents are read
// in a child process. No "@/" imports, so node --test can load it directly.
import { execFile } from "node:child_process";
import type { Dirent, Stats } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ProjectEntry } from "./router";

export const PROJECTS_ROOT = path.join(os.homedir(), "Desktop", "projecten");
export const VAULT_DIR = path.join(os.homedir(), "Documents", "Obsidian Vault");

// shortcut: Node has no st_flags. A file iCloud evicted ("dataless") has 0 blocks on disk. This also flags
// empty files (harmless: nothing to read) and may miss a half-downloaded file; use `stat -f %Sf` if that matters.
export const isDataless = (st: Stats) => st.isFile() && st.blocks === 0;

export function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([p.catch(() => fallback), late]).finally(() => clearTimeout(timer));
}

// A timeout stops the waiting, not the call: a readdir on iCloud, or behind an open "allow Documents" question, keeps
// its thread. Node has 4 of those, so four such calls and the whole server stops serving files. Hence one call at a
// time per top folder, and none at all while one is stuck. On globalThis: Next loads this module once per route.
interface Lane { queue: Promise<unknown>; stuck: boolean }
const g = globalThis as typeof globalThis & { __ohLanes?: Map<string, Lane> };
const lanes = (g.__ohLanes ??= new Map());
const laneOf = (p: string) => ["Documents", "Desktop"].find((d) => `${p}/`.startsWith(path.join(os.homedir(), d) + "/")) ?? "other";

export function slowFs<T>(p: string, op: () => Promise<T>, ms: number, fallback: T, lane = laneOf(p)): Promise<T> {
  const l: Lane = lanes.get(lane) ?? { queue: Promise.resolve(), stuck: false };
  lanes.set(lane, l);
  const turn = l.queue.then(async () => {
    if (l.stuck) return fallback;
    const run = op();
    const settled = run.then(() => true, () => true);
    if (await withTimeout(settled, ms, false)) return run.catch(() => fallback);
    l.stuck = true;
    void settled.then(() => (l.stuck = false));
    return fallback;
  });
  l.queue = turn;
  return turn;
}

const readdir = (dir: string) => slowFs<Dirent[] | null>(dir, () => fs.readdir(dir, { withFileTypes: true }), 1500, null);
const lstat = (p: string) => slowFs<Stats | null>(p, () => fs.lstat(p), 1000, null);

export async function dirExists(p: string): Promise<boolean> {
  return (await lstat(p))?.isDirectory() === true;
}

const INDEX_SKIP = new Set(["node_modules", "archief", "_backups", "dist", "out", "screenshots"]);

// Projects = folders with an AGENTS.md, up to 3 levels deep. Archive and the dagboek are never routed to.
export async function scanProjects(root = PROJECTS_ROOT, maxDepth = 3): Promise<ProjectEntry[]> {
  const found: ProjectEntry[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    const entries = await readdir(dir);
    if (!entries) return;
    if (depth > 0 && entries.some((e) => e.isFile() && e.name === "AGENTS.md")) {
      const name = path.basename(dir);
      if (/dagboek/i.test(name)) return; // the owner: never read the dagboek
      const [agents, folder] = await Promise.all([lstat(path.join(dir, "AGENTS.md")), lstat(dir)]);
      found.push({
        name,
        path: dir,
        group: path.relative(root, path.dirname(dir)),
        mtimeMs: Math.max(agents?.mtimeMs ?? 0, folder?.mtimeMs ?? 0),
        agentsLocal: !!agents && !isDataless(agents),
      });
      return;
    }
    if (depth >= maxDepth) return;
    const subdirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && !INDEX_SKIP.has(e.name));
    await Promise.all(subdirs.map((e) => walk(path.join(dir, e.name), depth + 1)));
  }
  await walk(root, 0);
  // shortcut: two projects with the same folder name -> the newest wins; rename one if that ever happens.
  const seen = new Set<string>();
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).filter((p) => !seen.has(p.name) && !!seen.add(p.name));
}

let indexCache: { at: number; list: ProjectEntry[] } | null = null;

export async function getProjectIndex(): Promise<ProjectEntry[]> {
  if (indexCache && Date.now() - indexCache.at < 60_000) return indexCache.list;
  const list = await scanProjects();
  indexCache = { at: Date.now(), list };
  return list;
}

export interface FileStatus {
  total: number;
  dataless: number;
  local: string[]; // up to 40 relative paths that can be read safely
  away: string[]; // notes (.md) that are only in iCloud, absolute paths
  deny: string[]; // Read rules for everything that is only in iCloud
  truncated: boolean;
  denied?: boolean; // macOS keeps the folder closed for the app that started this server
}

const WALK_SKIP = new Set(["node_modules", ".git", ".next", "dist", "out", ".obsidian", ".trash"]);
// "//abs/path" is an absolute path in Claude Code permission rules.
const readRule = (p: string, dir: boolean) => `Read(/${p}${dir ? "/**" : ""})`;

// Stat-only walk. A folder whose files are all dataless becomes one "folder/**" rule instead of one per file.
export async function fileStatus(root: string, maxFiles = 5000): Promise<FileStatus> {
  const s: FileStatus = { total: 0, dataless: 0, local: [], away: [], deny: [], truncated: false };
  async function walk(dir: string): Promise<boolean> {
    const entries = await readdir(dir);
    if (!entries) return true; // not readable in time: treat it as iCloud-only and block it
    const kids: { p: string; dir: boolean; off: boolean }[] = [];
    for (const e of entries) {
      if (s.total >= maxFiles) {
        s.truncated = true;
        break;
      }
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!WALK_SKIP.has(e.name)) kids.push({ p, dir: true, off: await walk(p) });
      } else if (e.isFile()) {
        s.total++;
        const st = await lstat(p);
        const off = !st || isDataless(st);
        if (off) {
          s.dataless++;
          if (st?.size && e.name.endsWith(".md")) s.away.push(p); // an empty note has nothing to download
        } else if (s.local.length < 40 && e.name !== ".DS_Store") s.local.push(path.relative(root, p));
        kids.push({ p, dir: false, off });
      }
    }
    if (kids.length > 0 && kids.every((k) => k.off)) return true;
    for (const k of kids) if (k.off) s.deny.push(readRule(k.p, k.dir));
    return false;
  }
  s.denied = await slowFs(root, () => fs.readdir(root).then(() => false, (e: NodeJS.ErrnoException) => e.code === "EPERM" || e.code === "EACCES"), 1500, false);
  if (await walk(root)) s.deny.push(readRule(root, true));
  return s;
}

const STATUS_MS = 60_000;
type Cached = { at: number; value: FileStatus | null; busy: Promise<FileStatus> | null };
const statusCache = new Map<string, Cached>();
// For the answer path: the last known status at once, refreshed behind it. A first walk gets 1.5 s; null = not known yet.
export async function quickStatus(root: string, waitMs = 1500): Promise<FileStatus | null> {
  const c = statusCache.get(root) ?? { at: 0, value: null, busy: null };
  statusCache.set(root, c);
  if (Date.now() - c.at > STATUS_MS && !c.busy) {
    c.busy = fileStatus(root).then((value) => {
      Object.assign(c, { at: Date.now(), value, busy: null });
      return value;
    });
    c.busy.catch(() => (c.busy = null));
  }
  return c.value ?? (c.busy ? withTimeout<FileStatus | null>(c.busy, waitMs, null) : null);
}

const asked = new Map<string, number>(); // iCloud download asked per file, at most once per 10 minutes
export function bringBackLater(files: string[], now = Date.now()): string[] {
  const todo = files.filter((f) => now - (asked.get(f) ?? 0) > 10 * 60_000);
  for (const f of todo) asked.set(f, now);
  if (todo.length) void bringBack(todo).catch(() => {});
  return todo;
}

// Before a Read: a file that is only in iCloud is asked for and waited on, so the read cannot hang.
export async function ensureLocal(file: string, waitMs = 6000): Promise<boolean> {
  const st = await lstat(file);
  if (!st || !st.isFile() || !st.size || !isDataless(st)) return true;
  await bringBack([file], waitMs);
  const after = await lstat(file);
  return !!after && !isDataless(after);
}

// Asks iCloud to put these files back on this Mac, and waits a moment for them. Nothing is read here.
export async function bringBack(files: string[], waitMs = 8000): Promise<void> {
  const end = Date.now() + waitMs;
  const todo = files.slice(0, 500);
  const ask = (f: string) => new Promise<void>((done) => execFile("/usr/bin/brctl", ["download", f], { timeout: 3000 }, () => done()));
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let f = todo.pop(); f && Date.now() < end; f = todo.pop()) await ask(f);
  }));
  let left = files;
  while (left.length && Date.now() < end) {
    const st = await Promise.all(left.map((f) => lstat(f)));
    left = left.filter((_, i) => !!st[i]?.size && isDataless(st[i]!));
    if (left.length) await new Promise((r) => setTimeout(r, 400));
  }
}

// Reads a small text file in a child process: a read stuck on iCloud would otherwise hold one of Node's 4 fs threads.
export async function readLocalText(file: string, maxBytes = 4000): Promise<string | null> {
  const st = await lstat(file);
  if (!st || !st.isFile() || isDataless(st)) return null;
  const read = new Promise<string | null>((resolve) => {
    execFile("/usr/bin/head", ["-c", String(maxBytes), file], { timeout: 3000, encoding: "utf8" }, (err, out) => resolve(err ? null : out));
  });
  return withTimeout(read, 4000, null);
}

// git status may hash evicted files (or read a dataless .git/HEAD) and pull them from iCloud: 20 s on studio-nova.
export async function gitUnsafe(dir: string, status: FileStatus): Promise<boolean> {
  if (status.dataless > 0) return true;
  const marks = await Promise.all([lstat(path.join(dir, ".git", "HEAD")), lstat(path.join(dir, ".git", "index"))]);
  return marks.some((st) => st !== null && isDataless(st));
}
