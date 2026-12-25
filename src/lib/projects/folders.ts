// The folder of a code project: an existing one the owner links, or a new one in ~/projects. Always the real path, never an
// iCloud or private place. Removing a project never removes its folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkPath } from "../guard.ts";
import type { PersonalProject } from "../personal";
import { tr } from "../i18n.ts";

export class FolderError extends Error {}

// Desktop and Documents sync to iCloud on this Mac; Library holds iCloud Drive, keys and app data.
const CLOSED = new Set(["desktop", "documents", "library"]);
const PRIVATE = /webmax|klanten|dagboek|keychain|mobile documents|icloud/i;

export function checkFolder(dir: string, home = os.homedir()): string {
  if (!path.isAbsolute(dir)) throw new FolderError(tr("Use the full path of the folder."));
  let real: string;
  try {
    real = fs.realpathSync.native(dir);
  } catch {
    throw new FolderError(tr("This folder does not exist."));
  }
  if (!fs.statSync(real).isDirectory()) throw new FolderError(tr("This is not a folder."));
  const parts = path.relative(fs.realpathSync.native(home), real).split(path.sep);
  if (!parts[0] || parts[0] === "..") throw new FolderError(tr("Pick a folder inside your home folder."));
  if (CLOSED.has(parts[0].toLowerCase())) throw new FolderError(tr("Folders in Desktop, Documents or Library are not allowed (iCloud)."));
  if (parts.some((p) => p.startsWith(".")) || PRIVATE.test(real)) throw new FolderError(tr("This folder is private."));
  // The same private places the guard keeps from the engine.
  if (checkPath(real, home)) throw new FolderError(tr("This folder is private."));
  return real;
}

/** A new, empty folder ~/projects/<name>. */
export function makeFolder(name: string, home = os.homedir()): string {
  const clean = name.trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,59}$/u.test(clean)) throw new FolderError(tr("Use letters, numbers, spaces, - or _ for the name."));
  const root = path.join(home, "projects");
  fs.mkdirSync(root, { recursive: true });
  const dir = path.join(checkFolder(root, home), clean);
  try {
    fs.mkdirSync(dir);
  } catch (err) {
    throw new FolderError((err as NodeJS.ErrnoException).code === "EEXIST" ? tr("That folder already exists. Link it instead.") : tr("Could not make the folder."));
  }
  return checkFolder(dir, home);
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Links or unlinks the folder of one Code project, the only place that sets `folder`. Never touches what is in it. */
export function applyFolder(projects: PersonalProject[], a: Record<string, unknown>, home?: string): PersonalProject {
  const p = projects.find((x) => x.id === a.id);
  if (!p?.code) throw new FolderError(tr("This Code project no longer exists."));
  if (a.action === "unlink") {
    delete p.folder;
    return p;
  }
  if (a.action !== "link" && a.action !== "create") throw new FolderError(tr("Unknown projects action."));
  const dir = a.action === "link" ? checkFolder(str(a.dir, 1000), home) : makeFolder(str(a.name, 60) || p.name, home);
  if (projects.some((x) => x !== p && x.folder === dir)) throw new FolderError(tr("Another project already uses this folder."));
  p.folder = dir;
  return p;
}

// Checked again at every run: the folder may be gone, or replaced by a link to somewhere private.
export function runFolder(p: PersonalProject | undefined, home?: string): { dir: string } | { error: string } | null {
  if (!p?.code || !p.folder) return null;
  try {
    return { dir: checkFolder(p.folder, home) };
  } catch (err) {
    return { error: (err as Error).message };
  }
}
