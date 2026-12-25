import type { PersonalProject } from "../personal";

export const SCHEMA_VERSION = 3;

export interface Migrated {
  [key: string]: unknown;
  schemaVersion: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, fallback: string) => (typeof v === "string" && v ? v : fallback);

// Code projects were once a list of their own: they join the one list, with the same id because chats and ideas point to it.
function moved(entry: Record<string, unknown>, id: string): PersonalProject {
  const dir = str(entry.dir, "");
  return {
    id,
    name: str(entry.name, dir.split("/").filter(Boolean).pop() ?? "Project"),
    icon: str(entry.icon, "code"),
    color: typeof entry.color === "number" ? entry.color : 0,
    desc: str(entry.desc, ""),
    instructions: "",
    bots: [],
    files: [],
    code: true,
    ...(dir.startsWith("/") && { folder: dir }),
    pinned: entry.pinned === true,
    archived: entry.archived === true || !dir.startsWith("/"),
    updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
  };
}

// Pure and idempotent. Never throws and never drops data: the old list is also kept as it was in `unmigrated`.
export function migrateState(raw: unknown): Migrated {
  const out: Record<string, unknown> = isObject(raw) ? { ...raw } : raw == null ? {} : { unmigrated: raw };
  const version = out.schemaVersion;
  if (typeof version !== "number" || !(version >= SCHEMA_VERSION)) out.schemaVersion = SCHEMA_VERSION;

  // The T3 Code connector is gone: a bot that had it goes on without.
  if (Array.isArray(out.bots)) out.bots = out.bots.map((b) => (isObject(b) && Array.isArray(b.connectors) && b.connectors.includes("t3") ? { ...b, connectors: b.connectors.filter((c) => c !== "t3") } : b));

  // Version 2: a chosen Auto beats the model of the bot. Before that a stored Auto meant "not chosen", so that one goes.
  if (!(typeof version === "number" && version >= 2) && Array.isArray(out.threads) && Array.isArray(out.bots)) {
    const picks = new Set(out.bots.filter((b) => isObject(b) && b.pick).map((b) => (b as { id: unknown }).id));
    out.threads = out.threads.map((t) => {
      if (!isObject(t) || !isObject(t.pick) || t.pick.model !== "auto" || t.pick.effort !== "auto" || !Array.isArray(t.bots) || t.bots.length !== 1 || !picks.has(t.bots[0])) return t;
      const { pick: _, ...rest } = t;
      return rest;
    });
  }

  // Version 3: Bypass is the default, also for chats that exist. Task chats keep what they had.
  if (!(typeof version === "number" && version >= 3) && Array.isArray(out.threads)) {
    out.threads = out.threads.map((t) => {
      if (!isObject(t) || t.task || t.mode === undefined) return t;
      const { mode: _, ...rest } = t;
      return rest;
    });
  }

  const list = out.codeProjects;
  delete out.codeProjects;
  if (list === undefined || (Array.isArray(list) && !list.length)) return out as Migrated;
  out.unmigrated = out.unmigrated === undefined ? { codeProjects: list } : { previous: out.unmigrated, codeProjects: list };
  if (!Array.isArray(list)) return out as Migrated;

  const projects = Array.isArray(out.projects) ? [...(out.projects as PersonalProject[])] : [];
  const ids = new Set(projects.map((p) => p.id));
  for (const entry of list) {
    if (!isObject(entry)) continue;
    let id = str(entry.id, "code-recovered");
    for (let n = 2; ids.has(id); n++) id = `${str(entry.id, "code-recovered")}-${n}`;
    ids.add(id);
    projects.push(moved(entry, id));
  }
  out.projects = projects;
  return out as Migrated;
}
