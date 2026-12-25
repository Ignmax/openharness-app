// Read-only view of an Obsidian vault. The root is always passed in by the server, never taken from a request.
// Private notes look exactly like notes that do not exist: not listed, not linked, same "not found".
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { checkPath } from "./guard.ts";
import { bringBackLater, isDataless, readLocalText, slowFs } from "./local-context.ts";
import { NOTE_LINK } from "./note-link.ts";

export interface NoteRef { id: string; title: string }
export interface VaultList { status: "ok" | "missing" | "denied"; notes: NoteRef[] }
export interface Note extends NoteRef { away: boolean; markdown: string; obsidian: string }

const MAX_NOTES = 5000;
const MAX_BYTES = 500_000;

const hidden = (root: string, rel: string) => rel.split(path.sep).some((s) => s.startsWith(".")) || /dagboek/i.test(rel) || !!checkPath(path.join(root, rel), root);
const ref = (id: string): NoteRef => ({ id, title: path.basename(id, ".md") });
const stat = (p: string) => slowFs(p, () => fs.lstat(p), 1000, null);

export async function listNotes(root: string): Promise<VaultList> {
  const status = await slowFs<VaultList["status"]>(
    root,
    () => fs.readdir(root).then(() => "ok" as const, (e: NodeJS.ErrnoException) => (e.code === "EPERM" || e.code === "EACCES" ? ("denied" as const) : ("missing" as const))),
    1500,
    "denied", // no answer usually means that macOS is still asking whether the app may read Documents
  );
  if (status !== "ok") return { status, notes: [] };
  const notes: NoteRef[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await slowFs<Dirent[]>(root, () => fs.readdir(path.join(root, dir), { withFileTypes: true }), 1500, []);
    for (const e of entries) {
      const rel = path.join(dir, e.name);
      // A symlink is neither a file nor a folder here, so it is never followed.
      if (notes.length >= MAX_NOTES || hidden(root, rel)) continue;
      if (e.isDirectory()) await walk(rel);
      else if (e.isFile() && e.name.endsWith(".md")) notes.push(ref(rel));
    }
  };
  await walk("");
  return { status, notes: notes.sort((a, b) => a.title.localeCompare(b.title)) };
}

// The absolute path of a note id, or null. A symlink anywhere on the way is refused.
export async function notePath(root: string, id: string): Promise<string | null> {
  const real = await slowFs<string | null>(root, () => fs.realpath(root), 1000, null);
  if (!real || !id.endsWith(".md") || id.includes("\0")) return null;
  const abs = path.resolve(real, id);
  const rel = path.relative(real, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel) || hidden(real, rel)) return null;
  if ((await slowFs<string | null>(abs, () => fs.realpath(abs), 1000, null)) !== abs) return null;
  return (await stat(abs))?.isFile() ? abs : null;
}

const key = (s: string) => s.normalize("NFC").toLowerCase().replace(/\.md$/, "");

// Obsidian finds a link by full path or by name alone; with two of one name the shortest path wins.
function resolver(notes: NoteRef[]) {
  const map = new Map<string, string>();
  for (const n of [...notes].sort((a, b) => a.id.length - b.id.length)) {
    for (const k of [key(n.id), key(n.title)]) if (!map.has(k)) map.set(k, n.id);
  }
  return (target: string) => map.get(key(target.trim())) ?? null;
}

const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/;
const WIKI = /!?\[\[([^[\]\n]+?)\]\]/g;

// Every [[link]] outside code: [[a]], [[a|b]], [[a#heading]], [[a\|b]] in a table.
export function mapWikilinks(text: string, fn: (target: string, label: string) => string): string {
  return text
    .split(CODE)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(WIKI, (_, inner: string) => {
            const [link, ...alias] = inner.split(/\\?\|/);
            const [target] = link.split("#");
            return fn(target.trim(), alias.join("|").trim() || link.trim().replace(/^#/, ""));
          }),
    )
    .join("");
}

export function renderNote(text: string, id: string, notes: NoteRef[]): string {
  const find = resolver(notes);
  const body = text.replace(/^---\n[\s\S]*?\n---(\n|$)/, "");
  return mapWikilinks(body, (target, label) => {
    const to = target ? find(target) : id;
    return to ? `[${label}](${NOTE_LINK}${encodeURIComponent(to).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})` : label;
  });
}

export const obsidianUrl = (root: string, id: string) => `obsidian://open?vault=${encodeURIComponent(path.basename(root))}&file=${encodeURIComponent(id.replace(/\.md$/, ""))}`;

export async function readNote(root: string, id: string, list?: NoteRef[]): Promise<Note | null> {
  const file = await notePath(root, id);
  const st = file ? await stat(file) : null;
  if (!file || !st) return null;
  const rel = path.relative(await slowFs(root, () => fs.realpath(root), 1000, root), file);
  const base = { ...ref(rel), obsidian: obsidianUrl(root, rel) };
  if (st.size && isDataless(st)) {
    bringBackLater([file]); // asked from iCloud, never waited for
    return { ...base, away: true, markdown: "" };
  }
  const text = st.size ? await readLocalText(file, MAX_BYTES) : "";
  if (text === null) return { ...base, away: true, markdown: "" };
  return { ...base, away: false, markdown: renderNote(text, rel, list ?? (await listNotes(root)).notes) };
}

const links = new Map<string, { mtime: number; targets: string[] }>();

// shortcut: reads every local note once, then only changed ones; keep an index on disk if a vault gets too big for that.
export async function backlinks(root: string, id: string): Promise<NoteRef[] | null> {
  if (!(await notePath(root, id))) return null;
  const { notes } = await listNotes(root);
  const find = resolver(notes);
  const found: NoteRef[] = [];
  const todo = notes.filter((n) => n.id !== id);
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let n = todo.pop(); n; n = todo.pop()) {
        const file = path.join(root, n.id);
        const st = await stat(file);
        if (!st) continue;
        let entry = links.get(file);
        if (entry?.mtime !== st.mtimeMs) {
          const text = await readLocalText(file, MAX_BYTES);
          if (text === null) continue; // only in iCloud
          const targets: string[] = [];
          mapWikilinks(text, (t, l) => (t && targets.push(t), l));
          links.set(file, (entry = { mtime: st.mtimeMs, targets }));
        }
        if (entry.targets.some((t) => find(t) === id)) found.push(n);
      }
    }),
  );
  return found.sort((a, b) => a.title.localeCompare(b.title));
}
