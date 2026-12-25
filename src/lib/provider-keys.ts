// API key storage behind one small interface, so it can move to Keychain later. Several keys per provider.
// Stored in data/keys.json with mode 0600, written atomically. No "@/" imports so node --test can load it directly.
import { randomBytes } from "node:crypto";
import path from "node:path";
import { isAccountId, MAIN_ACCOUNT } from "./models.ts";
import { sanitizeErrorMessage } from "./security.ts";
import { DATA_DIR, readJsonFile, withFileLock, writeFileSecureAtomic } from "./state-core.ts";
import { mark, tr } from "./i18n.ts";

const MIN_KEY_LEN = 8;
const MAX_KEY_LEN = 500;
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const FORBIDDEN_IDS = new Set(["__proto__", "constructor", "prototype"]);
const DEFAULT_KEYS_FILE = path.join(DATA_DIR, "keys.json");

export interface StoredKey {
  key: string; // "" for keyless local server (ollama/lmstudio)
  local: boolean;
}

export interface KeyHint {
  id: string;
  hint: string; // last 4 characters, or "" for keyless local server
  local: boolean;
}

// One provider as the app may see it: never a key, only its last 4 characters.
export interface KeyEntry {
  local: boolean;
  defaultAccount: string;
  accounts: { id: string; name: string; hint: string }[];
}

export interface KeyStore {
  get(id: string, account?: string): StoredKey | null; // no account = the default one; a gone one is null, never another
  info(id: string): KeyEntry | null; // null: not connected
  set(id: string, rawKey: unknown): string; // the default key, made as "main" when there is none
  add(id: string, rawKey: unknown, name?: unknown): string; // returns the account id
  replace(id: string, account: string, rawKey: unknown, name?: unknown): void;
  rename(id: string, account: string, name: unknown): void;
  setDefault(id: string, account: string): void;
  removeAccount(id: string, account: string): void;
  setLocal(id: string): void;
  remove(id: string): boolean;
  listHints(): KeyHint[];
}

// A name is only a label: 1 to 40 characters, no control characters, unique within its provider.
export function cleanName(raw: unknown, taken: string[]): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name.length > 40 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(name)) throw new Error(tr("Give it a name of 1 to 40 characters."));
  if (taken.some((t) => t.toLowerCase() === name.toLowerCase())) throw new Error(tr("There is already one called {name}.", { name }));
  return name;
}

export function freeName(prefix: string, taken: string[]): string {
  let n = 2;
  while (taken.some((t) => t.toLowerCase() === `${prefix} ${n}`.toLowerCase())) n++;
  return `${prefix} ${n}`;
}

export function validateProviderId(raw: unknown): string {
  if (typeof raw !== "string" || !PROVIDER_ID.test(raw) || raw.includes("..") || FORBIDDEN_IDS.has(raw)) {
    throw new Error(tr("Unknown provider."));
  }
  return raw;
}

// Validate a pasted API key without ever echoing the value back in an error message.
export function validateApiKey(raw: unknown): string {
  if (typeof raw !== "string") throw new Error(tr("This key is not valid."));
  const key = raw.trim();
  if (key.length < MIN_KEY_LEN || key.length > MAX_KEY_LEN) {
    throw new Error(tr("API key must be {min} to {max} characters.", { min: MIN_KEY_LEN, max: MAX_KEY_LEN }));
  }
  if (/[\s\u0000-\u001f\u007f-\u009f]/.test(key)) {
    throw new Error(tr("API key must not contain whitespace or control characters."));
  }
  if (/[^\x21-\x7e]/.test(key)) {
    throw new Error(tr("This key is not valid."));
  }
  return key;
}

export const keyHint = (key: string): string => (key ? key.slice(-4) : "");

// Remove any trace of a key (plus common auth header patterns) from text before returning or logging it.
export function scrubKey(text: string, key?: string | null): string {
  let out = text;
  if (key && key.length >= 4) {
    out = out.split(key).join("[REDACTED]");
    const encoded = encodeURIComponent(key);
    if (encoded !== key) out = out.split(encoded).join("[REDACTED]");
  }
  out = out.replace(/(x-api-key["']?\s*[:=]\s*["']?)[^"',\s}]+/gi, "$1[REDACTED]");
  return sanitizeErrorMessage(out);
}

type Raw = Record<string, unknown>;
interface Rec {
  id: string;
  name: string;
  key: string;
  savedAt: number;
}

const isObject = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const validId = (id: unknown): id is string => typeof id === "string" && PROVIDER_ID.test(id) && !id.includes("..") && !FORBIDDEN_IDS.has(id);
const isRec = (v: unknown): v is Rec => isObject(v) && isAccountId(v.id) && typeof v.name === "string" && typeof v.key === "string" && !!v.key;
const time = (v: unknown) => (typeof v === "number" ? v : 0);

// Both shapes: one key per provider (before) and a default with a list (now). Anything else is left alone.
function view(v: unknown): { local: boolean; def: string; accounts: Rec[] } | null {
  if (!isObject(v)) return null;
  if (v.local === true) return { local: true, def: MAIN_ACCOUNT, accounts: [{ id: MAIN_ACCOUNT, name: mark("This Mac"), key: "", savedAt: time(v.savedAt) }] };
  if (Array.isArray(v.accounts)) {
    const accounts = v.accounts.filter(isRec).filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i);
    if (!accounts.length) return null;
    return { local: false, def: typeof v.default === "string" ? v.default : accounts[0].id, accounts };
  }
  if (typeof v.key !== "string" || !v.key) return null;
  return { local: false, def: MAIN_ACCOUNT, accounts: [{ id: MAIN_ACCOUNT, name: mark("Main"), key: v.key, savedAt: time(v.savedAt) }] };
}

export function createKeyStore(filePath = DEFAULT_KEYS_FILE): KeyStore {
  function parse(raw: unknown): Raw {
    if (!isObject(raw)) throw new TypeError("not an object");
    return raw;
  }
  const readAll = (): Raw => readJsonFile(filePath, parse) ?? {};
  const entryOf = (all: Raw, id: string) => (validId(id) && Object.hasOwn(all, id) ? view(all[id]) : null);
  // Every change reads the newest file inside the lock, so two windows never undo each other's key. The file is
  // edited as it is read: what this code does not understand is written back untouched.
  const change = <T>(fn: (all: Raw) => T): T =>
    withFileLock(filePath, () => {
      const all = readAll();
      const result = fn(all);
      writeFileSecureAtomic(filePath, JSON.stringify(all, null, 2), 0o600);
      return result;
    });

  // The entry of one provider in the new shape, ready to be changed.
  function upgrade(all: Raw, id: string): Raw & { accounts: unknown[] } {
    const old = Object.hasOwn(all, id) && isObject(all[id]) ? (all[id] as Raw) : {};
    if (Array.isArray(old.accounts) && old.local !== true) return (all[id] = old) as Raw & { accounts: unknown[] };
    const seen = old.local === true ? null : view(old);
    const { key: _k, local: _l, savedAt: _s, ...rest } = old;
    const next = { ...rest, ...(seen && { default: seen.def }), accounts: (seen?.accounts ?? []) as unknown[] };
    return (all[id] = next);
  }

  // One account that is there, for a change. Throws before anything is written.
  function account(all: Raw, id: string, accountId: string) {
    if (!entryOf(all, id)?.accounts.some((a) => a.id === accountId)) throw new Error(tr("That key no longer exists."));
    const entry = upgrade(all, id);
    return { entry, rec: entry.accounts.filter(isRec).find((a) => a.id === accountId)! };
  }
  const names = (entry: { accounts: unknown[] }, but?: string) => entry.accounts.filter(isRec).filter((a) => a.id !== but).map((a) => a.name);

  function addTo(all: Raw, id: string, key: string, name: unknown): string {
    const entry = upgrade(all, id);
    const used = entry.accounts.map((a) => (isObject(a) ? a.id : null));
    const first = !entry.accounts.some(isRec);
    let next = MAIN_ACCOUNT;
    while (used.includes(next) || (!first && next === MAIN_ACCOUNT)) next = randomBytes(4).toString("hex");
    const label = name === undefined ? (first ? mark("Main") : freeName(mark("Key"), names(entry))) : cleanName(name, names(entry));
    entry.accounts.push({ id: next, name: label, key, savedAt: Date.now() });
    if (first) entry.default = next;
    return next;
  }

  return {
    get(id: string, accountId?: string): StoredKey | null {
      const e = entryOf(readAll(), id);
      const rec = e?.accounts.find((a) => a.id === (accountId ?? e.def));
      return e && rec ? { key: rec.key, local: e.local } : null;
    },
    info(id: string): KeyEntry | null {
      const e = entryOf(readAll(), id);
      return e && { local: e.local, defaultAccount: e.def, accounts: e.accounts.map((a) => ({ id: a.id, name: a.name, hint: keyHint(a.key) })) };
    },
    set(id: string, rawKey: unknown): string {
      const pid = validateProviderId(id);
      const key = validateApiKey(rawKey);
      change((all) => {
        const e = entryOf(all, pid);
        if (!e || e.local || !e.accounts.some((a) => a.id === e.def)) return void addTo(all, pid, key, undefined);
        Object.assign(account(all, pid, e.def).rec, { key, savedAt: Date.now() });
      });
      return keyHint(key);
    },
    add(id: string, rawKey: unknown, name?: unknown): string {
      const pid = validateProviderId(id);
      const key = validateApiKey(rawKey);
      return change((all) => addTo(all, pid, key, name));
    },
    replace(id: string, accountId: string, rawKey: unknown, name?: unknown): void {
      const pid = validateProviderId(id);
      const key = validateApiKey(rawKey);
      change((all) => {
        const { entry, rec } = account(all, pid, accountId);
        if (name !== undefined) rec.name = cleanName(name, names(entry, accountId));
        Object.assign(rec, { key, savedAt: Date.now() });
      });
    },
    rename(id: string, accountId: string, name: unknown): void {
      const pid = validateProviderId(id);
      change((all) => {
        const { entry, rec } = account(all, pid, accountId);
        rec.name = cleanName(name, names(entry, accountId));
      });
    },
    setDefault(id: string, accountId: string): void {
      const pid = validateProviderId(id);
      change((all) => void (account(all, pid, accountId).entry.default = accountId));
    },
    removeAccount(id: string, accountId: string): void {
      const pid = validateProviderId(id);
      change((all) => {
        const before = entryOf(all, pid);
        const { entry } = account(all, pid, accountId);
        if (before!.def === accountId && before!.accounts.length > 1) {
          throw new Error(tr("This is the default. Make another one the default first; only the last one can be removed like this."));
        }
        entry.accounts = entry.accounts.filter((a) => !isObject(a) || a.id !== accountId);
        if (!entry.accounts.length) delete all[pid];
      });
    },
    setLocal(id: string): void {
      const pid = validateProviderId(id);
      change((all) => void (all[pid] = { key: "", local: true, savedAt: Date.now() }));
    },
    remove(id: string): boolean {
      const pid = validateProviderId(id);
      return change((all) => Object.hasOwn(all, pid) && delete all[pid]);
    },
    listHints(): KeyHint[] {
      return Object.entries(readAll()).flatMap(([id, v]) => {
        const e = validId(id) ? view(v) : null;
        return e ? [{ id, hint: keyHint(e.accounts.find((a) => a.id === e.def)?.key ?? ""), local: e.local }] : [];
      });
    },
  };
}

export const providerKeys = createKeyStore();
