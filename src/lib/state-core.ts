// The data files (chats, keys, usage, memory): one locked read-change-write path. Path and shape are passed in, so
// node --test can drive it on a temp file (no "@/" imports). Server wiring: src/lib/store.ts.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// OPENHARNESS_DATA: a test run gets its own folder, so it never touches the real chats and keys.
export const DATA_DIR = path.resolve(process.env.OPENHARNESS_DATA || "data");

export function writeFileSecureAtomic(filePath: string, content: string, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode });
  try {
    fs.chmodSync(tmpPath, mode);
  } catch {
    // Ignore on filesystems without POSIX chmod
  }
  fs.renameSync(tmpPath, filePath);
}

// Between processes (the app next to a dev server). The kernel holds the lock (an empty SQLite file) and drops it when a
// process dies, so nobody has to guess whether a lock is old. Inside one process a synchronous section is never interrupted.
const g = globalThis as { __ohLocks?: Map<string, { db: DatabaseSync; held: boolean }> };
const locks = (g.__ohLocks ??= new Map());
export function withFileLock<T>(file: string, fn: () => T): T {
  let lock = locks.get(file);
  if (!lock) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    lock = { db: new DatabaseSync(`${file}.lock.db`, { timeout: 10_000 }), held: false };
    locks.set(file, lock);
  }
  if (lock.held) return fn();
  lock.db.exec("BEGIN IMMEDIATE");
  lock.held = true;
  try {
    return fn();
  } finally {
    lock.held = false;
    lock.db.exec("ROLLBACK");
  }
}

// null: there is no file yet. A damaged file is set aside under another name, never written over.
export function readJsonFile<T>(file: string, parse: (raw: unknown) => T): T | null {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err; // unreadable is not empty: never start over on top of real data
  }
  try {
    return parse(JSON.parse(text));
  } catch (err) {
    const kept = `${file}.corrupt-${Date.now()}`;
    fs.renameSync(file, kept);
    // Only the kind of error: the message of a JSON error quotes the file, and that can be a key.
    console.error(`[openharness] ${path.basename(file)} could not be read, kept as ${path.basename(kept)} (${(err as Error).name})`);
    return null;
  }
}

// The parsed form of each file, so that a read does not parse megabytes again. It counts only while time, size and inode
// are those of the file it came from (another process, or a crash, changes at least one).
const shared = globalThis as { __ohParsed?: Map<string, { version: string; value: unknown }> };
const parsed = (shared.__ohParsed ??= new Map());
const versionOf = (file: string) => {
  const st = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  return st ? `${st.mtimeNs}:${st.size}:${st.ino}` : null;
};

// For reading only: everyone gets the same object.
export function readShared<T>(file: string): T | null {
  const version = versionOf(file); // before the read: a newer file then only means one more read next time
  if (!version) return null;
  const known = parsed.get(file);
  if (known?.version === version) return known.value as T;
  const value = readJsonFile(file, (raw) => raw as T);
  if (value !== null) parsed.set(file, { version, value });
  return value;
}

// Much cheaper than parsing again. Keys without a value are left out, as JSON does.
function copy<T>(v: T): T {
  if (Array.isArray(v)) return v.map(copy) as T;
  if (!v || typeof v !== "object") return v;
  const out: Record<string, unknown> = {};
  for (const key in v) if (v[key] !== undefined) out[key] = copy(v[key]);
  return out as T;
}

export function createStateStore<S>(o: { file: string; create: () => S; restore: (raw: unknown) => S }) {
  const save = (s: S) => writeFileSecureAtomic(o.file, JSON.stringify(s));
  const key = `${o.file}\0state`; // apart from readShared: this one holds the restored state
  let busy = false;

  // Every caller gets its own copy: what it changes never reaches the next one.
  const read = (): S | null => {
    const version = versionOf(o.file);
    const known = parsed.get(key);
    if (version && known?.version === version) return copy(known.value as S);
    const state = readJsonFile(o.file, o.restore);
    if (version && state !== null) parsed.set(key, { version, value: copy(state) });
    return state;
  };

  // The only way to change the state. `fn` is synchronous; when it throws, nothing is saved.
  function update<T>(fn: (state: S) => T): T {
    if (busy) throw new Error("Nested state update.");
    return withFileLock(o.file, () => {
      busy = true;
      try {
        const state = read() ?? o.create();
        const result = fn(state);
        if (result instanceof Promise) throw new Error("A state update cannot wait: do the async work first.");
        save(state);
        const version = versionOf(o.file)!; // still locked: this is the file just written
        const value = o.restore(copy(state));
        parsed.set(key, { version, value });
        parsed.set(o.file, { version, value });
        return result;
      } finally {
        busy = false;
      }
    });
  }

  return { update, load: (): S => read() ?? update((s) => s) };
}
