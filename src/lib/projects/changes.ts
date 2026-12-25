// What changed in a linked folder since a Code session started. Read only: accepting and refusing is the approval card.
// No "@/" imports: node --test loads this.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { checkPath, realish } from "../guard.ts";
import { DATA_DIR, writeFileSecureAtomic } from "../state-core.ts";
import { tr } from "../i18n.ts";

export interface FileChange {
  path: string; // inside the folder
  status: "new" | "changed" | "deleted";
  diff: string[]; // lines that start with "+", "-", " " or "@"
  note?: string;
}

const SKIP = new Set([".git", "node_modules", ".next", "dist", "build", "out", "coverage", "target", ".venv"]);
const PRIVATE = /(^|\/)\.env|webmax|klanten|dagboek|keychain|\.(pem|key|p12)$|keys\.json$/i;
const MAX_FILES = 40;
const MAX_BYTES = 200_000;
const MAX_LINES = 400;
const MAX_SCAN = 20_000;

// The app runs this outside the sandbox: only commands that start no filter, textconv or fsmonitor of the repository.
const run = (cmd: string, args: string[], input?: string): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    const child = execFile(cmd, args, { timeout: 5000, maxBuffer: 2_000_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" } }, (err, out) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : -1) : 0, out }),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
const git = (dir: string, args: string[], input?: string) => run("git", ["-C", dir, "-c", "core.fsmonitor=false", ...args], input);

const hidden = (dir: string, rel: string) => PRIVATE.test(rel) || !!checkPath(path.join(dir, rel), dir);

const keptIn = (threadId: string) => path.join(DATA_DIR, "before", threadId.replace(/[^\w-]/g, "_"));
export const dropBefore = (threadId: string) => rmSync(keptIn(threadId), { recursive: true, force: true });

/** The file as it was before claude's first edit in this chat: a folder without git has no other "before". */
export function keepBefore(threadId: string, file: string): void {
  const real = realish(file);
  if (PRIVATE.test(real) || checkPath(real, path.dirname(real))) return;
  for (let d = path.dirname(real); d !== path.dirname(d); d = path.dirname(d)) if (existsSync(path.join(d, ".git"))) return; // git knows
  const to = path.join(keptIn(threadId), `${createHash("sha1").update(real).digest("hex")}.json`);
  if (existsSync(to)) return;
  let before: string | null = null; // null: it was not there
  try {
    const st = statSync(real);
    if (!st.isFile() || st.size > MAX_BYTES || (st.size > 0 && st.blocks === 0)) return; // not from iCloud
    before = readFileSync(real, "utf8");
    if (before.includes("\0")) return;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") return;
  }
  writeFileSecureAtomic(to, JSON.stringify({ path: real, before }));
}

function keptBefore(threadId: string): Map<string, string | null> {
  const dir = keptIn(threadId);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
  return new Map(files.map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { path: string; before: string | null }).map((k) => [k.path, k.before]));
}

async function changedSince(dir: string, since: number): Promise<string[]> {
  const found: string[] = [];
  const queue = [""];
  let seen = 0;
  while (queue.length && seen < MAX_SCAN) {
    const at = queue.shift()!;
    for (const e of await fs.readdir(path.join(dir, at), { withFileTypes: true }).catch(() => [])) {
      seen++;
      const rel = path.join(at, e.name);
      if (e.isDirectory()) !SKIP.has(e.name) && queue.push(rel);
      else if (e.isFile()) {
        // Links are skipped: they could point out of the folder. ctime also counts a renamed file.
        const st = await fs.lstat(path.join(dir, rel)).catch(() => null);
        if (st && Math.max(st.mtimeMs, st.ctimeMs) >= since) found.push(rel);
      }
    }
  }
  return found.sort();
}

const added = (text: string, sign = "+") => text.replace(/\n$/, "").split("\n").map((l) => sign + l);
const capped = (f: FileChange): FileChange =>
  f.diff.length > MAX_LINES ? { ...f, diff: f.diff.slice(0, MAX_LINES), note: tr("{n} more lines", { n: f.diff.length - MAX_LINES }) } : f;

/** Without git the "before" is what `keepBefore` saved for this chat, else the edits on its approval cards (`seen`). */
export async function listChanges(dir: string, since: number, seen: { path: string; before: string; after: string }[] = [], threadId = ""): Promise<{ files: FileChange[]; more: number }> {
  const repo = (await git(dir, ["rev-parse", "--is-inside-work-tree"])).out.trim() === "true";
  let paths = await changedSince(dir, since);
  if (repo && paths.length) {
    const ignored = new Set((await git(dir, ["check-ignore", "-z", "--stdin"], paths.join("\0"))).out.split("\0"));
    paths = paths.filter((p) => !ignored.has(p));
  }
  const kept = repo || !threadId ? new Map<string, string | null>() : keptBefore(threadId);
  // shortcut: a deleted file has no time, so git lists every uncommitted delete; without git only the deletes of files
  // that were edited in this chat are seen.
  const gone = repo
    ? (await git(dir, ["ls-files", "--deleted", "-z"])).out.split("\0").filter(Boolean)
    : [...kept.keys()].filter((f) => !existsSync(f)).map((f) => path.relative(realish(dir), f)).filter((rel) => !rel.startsWith(".."));
  const files: FileChange[] = [];
  let more = 0;
  for (const rel of [...paths, ...gone]) {
    if (hidden(dir, rel)) continue;
    if (files.length >= MAX_FILES) {
      more++;
      continue;
    }
    const full = path.join(dir, rel);
    const st = await fs.lstat(full).catch(() => null);
    const old = repo ? await git(dir, ["cat-file", "blob", `HEAD:./${rel}`]) : null;
    // A string: what it was. Null: it was not there. Undefined: unknown.
    const was = old ? (old.code === 0 ? old.out : null) : kept.get(realish(full));
    if (!st) {
      if (typeof was === "string") files.push(capped({ path: rel, status: "deleted", diff: added(was, "-") }));
      continue;
    }
    if (st.size > MAX_BYTES) {
      files.push({ path: rel, status: "changed", diff: [], note: tr("Too large to show") });
      continue;
    }
    const text = await fs.readFile(full, "utf8");
    if (text.includes("\0")) {
      files.push({ path: rel, status: "changed", diff: [], note: tr("Binary file") });
    } else if (typeof was === "string") {
      if (was === text) continue;
      const d = await run("/usr/bin/diff", ["-u", "-", full], was);
      files.push(capped({ path: rel, status: "changed", diff: d.out.split("\n").slice(2).filter((l) => l && !l.startsWith("\\")) }));
    } else if (was === null) {
      files.push(capped({ path: rel, status: "new", diff: added(text) }));
    } else {
      const edits = seen.filter((e) => e.path === full);
      files.push(
        capped(
          edits.length
            ? { path: rel, status: edits[0].before ? "changed" : "new", diff: edits.flatMap((e) => [...(e.before ? added(e.before, "-") : []), ...added(e.after)]) }
            : { path: rel, status: "changed", diff: added(text, " "), note: tr("No earlier version, this is the file now") },
        ),
      );
    }
  }
  return { files, more };
}
