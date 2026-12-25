import { changeCore, dropIndex, readCore } from "@/lib/memory";
import { dropBefore } from "@/lib/projects/changes";
import fs from "node:fs";
import path from "node:path";
import { SETUP_BOT, DEFAULT_ME, ensureHomes } from "./personal";
import { locale, mark, setLang } from "./i18n";
import { DEFAULT_FAVORITES, parseFavorites, type EngineSettings } from "./models";
import { migrateState, SCHEMA_VERSION } from "./projects/schema";
import { validateSlugOrId } from "./security";
import { createStateStore, DATA_DIR, withFileLock, writeFileSecureAtomic } from "./state-core";
import type { OpenMuseState, WorkspaceFiles } from "./types";

const STATE_PATH = path.join(DATA_DIR, "openmuse-state.json");
const EXAMPLE_WORKSPACE_DIR = path.join(process.cwd(), "data", "workspace.example");
const WORKSPACE_DIR = path.resolve(process.env.OPENMUSE_WORKSPACE_DIR || path.join(DATA_DIR, "workspace"));

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
}

function formatShortDate(d: Date): string {
  // Short date, e.g. "18 Dec".
  return d.toLocaleDateString(locale(), { day: "numeric", month: "short" }).replace(/\.$/, "");
}

export function getWorkspaceDir(): string {
  ensureDirs();
  return WORKSPACE_DIR;
}

export function readWorkspaceFiles(): WorkspaceFiles {
  ensureDirs();
  const today = formatShortDate(new Date());
  const readOne = (filename: string, fallback: string) => {
    const p = path.join(WORKSPACE_DIR, filename);
    if (!fs.existsSync(p)) {
      const examplePath = path.join(EXAMPLE_WORKSPACE_DIR, filename);
      const seed = fs.existsSync(examplePath)
        ? fs.readFileSync(examplePath, "utf8")
        : fallback;
      writeFileSecureAtomic(p, seed, 0o600);
      return { content: seed, date: today };
    }
    const stat = fs.statSync(p);
    return {
      content: fs.readFileSync(p, "utf8"),
      date: formatShortDate(stat.mtime),
    };
  };

  const soul = readOne("SOUL.md", "# SOUL.md\n\nA calm, honest personal assistant.");
  const memory = readOne("MEMORY.md", "# MEMORY.md\n\n_No memories stored yet._");
  const heartbeat = readOne("HEARTBEAT.md", "# HEARTBEAT.md\n\n_No scheduled heartbeat rules yet._");

  return {
    soul: soul.content,
    soulUpdatedAt: soul.date,
    memory: readCore(), // one memory store (src/lib/memory.ts); MEMORY.md is only its start
    memoryUpdatedAt: memory.date,
    heartbeat: heartbeat.content,
    heartbeatUpdatedAt: heartbeat.date,
  };
}

export function writeWorkspaceFile(
  kind: "soul" | "memory" | "heartbeat",
  content: string
): WorkspaceFiles {
  ensureDirs();
  if (kind === "memory") {
    changeCore(() => content);
    return readWorkspaceFiles();
  }
  const filename =
    kind === "soul" ? "SOUL.md" : "HEARTBEAT.md";
  writeFileSecureAtomic(path.join(WORKSPACE_DIR, filename), content, 0o600);
  return readWorkspaceFiles();
}

// Read, change and write in one lock, so a fact from a chat and one from Settings never undo each other.
export const changeMemory = (fn: (memory: string) => string): WorkspaceFiles => (changeCore(fn), readWorkspaceFiles());

export function appendMemoryFact(fact: string): WorkspaceFiles {
  const files = readWorkspaceFiles();
  const trimmed = fact.trim();
  if (!trimmed || files.memory.includes(trimmed)) return files;
  const stamp = new Date().toLocaleDateString("en-GB", { month: "short", day: "numeric" });
  const updated = `${files.memory.trimEnd()}\n- **(${stamp})** ${trimmed}\n`;
  return writeWorkspaceFile("memory", updated);
}

// data/projects/<project>/<file>.txt; ids come from our own actions, but are checked as path parts anyway.
export function projectFilePath(projectId: string, fileId?: string): string {
  const dir = path.join(DATA_DIR, "projects", validateSlugOrId(projectId, "project").replace(/\./g, ""));
  return fileId ? path.join(dir, `${validateSlugOrId(fileId, "file").replace(/\./g, "")}.txt`) : dir;
}
export const writeProjectFile = (projectId: string, fileId: string, text: string) => writeFileSecureAtomic(projectFilePath(projectId, fileId), text);
export function readProjectFile(projectId: string, fileId: string): string {
  try {
    return fs.readFileSync(projectFilePath(projectId, fileId), "utf8");
  } catch {
    return "";
  }
}

/**
 * Clean from-scratch initial state — zero pre-populated personal data.
 */
export function createInitialState(): OpenMuseState {
  return {
    companion: {
      name: "OpenHarness",
      vibe: "Calm and honest",
      emoji: "✦",
      avatarUrl: "/assets/design/companion-headshot.svg",
      standingAvatarUrl: "/assets/design/companion-standing.svg",
    },
    settings: {
      invitesRemaining: 3,
      freeModels: [],
      favoriteModels: DEFAULT_FAVORITES,
      // EngineSettings; listed here so loading keeps them.
      ...({ autoSwitch: true, keepAwake: false, stayAwake: false, memoryPaused: false, language: "en", shopCountry: "", shopCurrency: "" } satisfies Required<EngineSettings>),
    },
    threads: [
      {
        id: "main-chat",
        title: mark("Main chat"),
        kind: "main",
        updatedAt: "New",
        messages: [],
      },
    ],
    pendingApprovals: [],
    approvalsHistory: [],
    scheduledTasks: [],
    activityLog: [],
    ideas: [],
    documents: [],
    media: [],
    bots: [structuredClone(SETUP_BOT)],
    deletedBots: [],
    projects: [],
    me: { ...DEFAULT_ME },
    schemaVersion: SCHEMA_VERSION,
    limits: null,
    accountLimits: {},
  };
}

function pick<T extends object>(defaults: T, saved?: Partial<T>): T {
  const out = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    if (saved && saved[key] !== undefined) out[key] = saved[key] as T[keyof T];
  }
  return out;
}

function restoreState(raw: unknown): OpenMuseState {
  const parsed = migrateState(raw) as Partial<OpenMuseState>;
  const defaults = createInitialState();
  // Only known keys are kept, so old state files with removed keys are tolerated.
  const result = pick(defaults, parsed);
  if (parsed.unmigrated !== undefined) result.unmigrated = parsed.unmigrated;
  result.companion = pick(defaults.companion, parsed.companion);
  result.settings = pick(defaults.settings, parsed.settings);
  result.settings.favoriteModels = parseFavorites(result.settings.favoriteModels);
  result.me = pick(defaults.me, parsed.me);
  result.threads = result.threads.filter((t) => (t.kind as string) !== "channel");
  ensureHomes(result);
  return result;
}

const store = createStateStore<OpenMuseState>({
  file: STATE_PATH,
  create: () => {
    const init = createInitialState();
    ensureHomes(init);
    return init;
  },
  restore: restoreState,
});
// loadState is for reading; every change goes through updateState, so two writers never undo each other.
// Also sets the language, so a message from the server speaks the same one as the screen.
export function loadState(): ReturnType<typeof store.load> {
  const state = store.load();
  setLang((state.settings as EngineSettings).language);
  return state;
}
// Deleted or cleared chats must leave the search index too: its pages keep old text (also after a bot or project delete).
export function updateState<T>(fn: (state: OpenMuseState) => T): T {
  let shrunk = false;
  let removed: string[] = [];
  const result = store.update((state) => {
    const had = state.threads.map((t) => [t.id, t.messages.length] as const);
    const result = fn(state);
    const now = new Map(state.threads.map((t) => [t.id, t.messages.length]));
    shrunk = had.some(([id, count]) => !((now.get(id) ?? -1) >= count));
    removed = had.map(([id]) => id).filter((id) => !now.has(id));
    return result;
  });
  // Only once it is saved: an index built in between would hold the old text, and a failed save keeps its chats.
  if (shrunk) dropIndex();
  removed.forEach(dropBefore);
  return result;
}
