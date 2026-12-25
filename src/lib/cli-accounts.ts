// The CLI programs and their logins. Stored here are only names, which one is the default and whether a login was ever
// seen working; the login itself stays with the program, in its own folder. No "@/" imports, so node --test loads it.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isAccountId, MAIN_ACCOUNT, parseApiModel } from "./models.ts";
import { cleanName, freeName } from "./provider-keys.ts";
import type { CliProviderId, ProviderModel } from "./providers.ts";
import { DATA_DIR, readJsonFile, withFileLock, writeFileSecureAtomic } from "./state-core.ts";
import { mark, tr } from "./i18n.ts";

export const CLI_NAMES: Record<CliProviderId, string> = { claude: "Claude", "codex-cli": "Codex", "opencode-cli": "OpenCode" };
const BIN: Record<CliProviderId, string> = { claude: "claude", "codex-cli": "codex", "opencode-cli": "opencode" };
const DEFAULT_FILE = path.join(DATA_DIR, "cli-accounts.json");
export const ACCOUNTS_DIR = path.join(DATA_DIR, "accounts");

export const binDirs = () => [path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
export const cliBin = (cli: CliProviderId): string | null => binDirs().map((d) => path.join(d, BIN[cli])).find((p) => fs.existsSync(p)) ?? null;

export const accountDir = (cli: CliProviderId, id: string, root = ACCOUNTS_DIR) => path.join(root, BIN[cli], id);

// What points a program at another login. Main is the login of this Mac: nothing is changed for it.
export function accountEnv(cli: CliProviderId, id: string, root = ACCOUNTS_DIR): Record<string, string> {
  if (id === MAIN_ACCOUNT) return {};
  if (!isAccountId(id)) throw new Error(tr("Unknown login."));
  const dir = accountDir(cli, id, root);
  if (cli === "claude") return { CLAUDE_CONFIG_DIR: dir };
  if (cli === "codex-cli") return { CODEX_HOME: dir };
  return { XDG_DATA_HOME: path.join(dir, "data"), XDG_STATE_HOME: path.join(dir, "state") };
}

// An added Codex login keeps its token in its own folder; without this it could land in one shared place.
export const codexStoreArgs = (id: string) => (id === MAIN_ACCOUNT ? [] : ["-c", 'cli_auth_credentials_store="file"']);

// The environment of a CLI: only what it needs, so no key or token of ours gets in.
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const from = process.env;
  const user = from.USER || os.userInfo().username;
  const env: Record<string, string> = {
    HOME: os.homedir(),
    PATH: [...binDirs(), ...(from.PATH || "/usr/bin:/bin").split(":")].join(":"),
    USER: user,
    LOGNAME: from.LOGNAME || user,
  };
  if (from.LANG) env.LANG = from.LANG;
  if (from.TMPDIR) env.TMPDIR = from.TMPDIR;
  return { ...env, ...extra } as NodeJS.ProcessEnv;
}

// OpenCode also reads a global config and instructions from the home folder; an empty config folder keeps them out.
export function opencodeEnv(configDir: string): Record<string, string> {
  return { OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_CONFIG_DIR: configDir, XDG_CONFIG_HOME: configDir };
}
export function emptyConfigDir(): string {
  const dir = path.join(os.tmpdir(), "oh-cli-empty");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

const commandEnv = (cli: CliProviderId, id: string, root = ACCOUNTS_DIR) =>
  childEnv({ ...(cli === "opencode-cli" ? opencodeEnv(emptyConfigDir()) : {}), ...accountEnv(cli, id, root) });

export function runCli(cli: CliProviderId, id: string, args: string[], o: { root?: string; timeoutMs?: number } = {}): Promise<{ code: number; stdout: string }> {
  const bin = cliBin(cli);
  if (!bin) return Promise.resolve({ code: 127, stdout: "" });
  return new Promise((resolve) => {
    const child = execFile(bin, args, { cwd: emptyConfigDir(), env: commandEnv(cli, id, o.root), timeout: o.timeoutMs ?? 20_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: String(stdout) });
    });
    child.stdin?.end();
  });
}

const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

// What the owner types in Terminal himself. The app never runs a login.
export function signInCommand(cli: CliProviderId, id: string, root = ACCOUNTS_DIR): string {
  const env = Object.entries(accountEnv(cli, id, root)).map(([k, v]) => `${k}=${shellQuote(v)}`);
  const cmd = cli === "claude" ? "claude auth login" : cli === "codex-cli" ? `codex login${id === MAIN_ACCOUNT ? "" : ` -c ${shellQuote('cli_auth_credentials_store="file"')}`}` : "opencode auth login";
  return [...env, cmd].join(" ");
}

export interface Login {
  id: string;
  name: string;
  ready: boolean; // checked once and seen working; only then it can answer
  hadMain?: boolean; // the Claude login of this Mac worked when this one was added, and has to keep working
}

export interface CliEntry {
  defaultAccount: string;
  accounts: Login[];
}

export interface CliStore {
  root: string;
  info(cli: CliProviderId): CliEntry | null; // null: not connected (Claude is always there)
  get(cli: CliProviderId, id?: string): Login | null; // no id = the default one; a gone one is null, never another
  connect(cli: CliProviderId): void; // the login already on this Mac
  add(cli: CliProviderId, name?: unknown, o?: { hadMain?: boolean }): string;
  markReady(cli: CliProviderId, id: string, ready?: boolean): void; // false: a check failed, it cannot answer now
  rename(cli: CliProviderId, id: string, name: unknown): void;
  setDefault(cli: CliProviderId, id: string): void;
  canRemove(cli: CliProviderId, id: string): void; // throws the reason
  remove(cli: CliProviderId, id: string): void;
}

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const isLogin = (v: unknown): v is Login => isObject(v) && isAccountId(v.id) && typeof v.name === "string";

export function createCliStore(file = DEFAULT_FILE, root = ACCOUNTS_DIR): CliStore {
  function parse(raw: unknown): Raw {
    if (!isObject(raw)) throw new TypeError("not an object");
    return raw;
  }
  const readAll = (): Raw => readJsonFile(file, parse) ?? {};
  function view(all: Raw, cli: CliProviderId): CliEntry | null {
    const v = isObject(all[cli]) ? (all[cli] as Raw) : {};
    const stored = (Array.isArray(v.accounts) ? v.accounts : []).filter(isLogin).filter((a, i, l) => l.findIndex((b) => b.id === a.id) === i);
    const accounts = stored.map((a) => ({ id: a.id, name: a.name, ready: a.ready === true, ...(a.hadMain === true && { hadMain: true }) }));
    if (cli === "claude") {
      const main = accounts.find((a) => a.id === MAIN_ACCOUNT);
      const rest = accounts.filter((a) => a !== main);
      return { defaultAccount: typeof v.default === "string" ? v.default : MAIN_ACCOUNT, accounts: [{ id: MAIN_ACCOUNT, name: main?.name ?? mark("This Mac"), ready: true }, ...rest] };
    }
    if (!accounts.length) return null;
    return { defaultAccount: typeof v.default === "string" ? v.default : accounts[0].id, accounts };
  }
  // Edited as it is read: what this code does not understand is written back untouched.
  const change = <T>(cli: CliProviderId, fn: (entry: Raw & { accounts: unknown[] }, seen: CliEntry | null) => T): T =>
    withFileLock(file, () => {
      const all = readAll();
      const seen = view(all, cli);
      const entry = (isObject(all[cli]) ? all[cli] : {}) as Raw & { accounts: unknown[] };
      if (!Array.isArray(entry.accounts)) entry.accounts = [];
      all[cli] = entry;
      const result = fn(entry, seen);
      if (!entry.accounts.length && cli !== "claude") delete all[cli];
      writeFileSecureAtomic(file, JSON.stringify(all, null, 2), 0o600);
      return result;
    });

  // One stored login, made for the main one of Claude, which is there without being written down.
  function stored(entry: Raw & { accounts: unknown[] }, seen: CliEntry | null, id: string): Login {
    const known = seen?.accounts.find((a) => a.id === id);
    if (!known) throw new Error(tr("That login no longer exists."));
    let rec = entry.accounts.filter(isLogin).find((a) => a.id === id);
    if (!rec) entry.accounts.push((rec = { ...known }));
    return rec;
  }
  // A default that can never answer makes way for the first one that can.
  function adopt(entry: Raw & { accounts: unknown[] }, cli: CliProviderId, id: string) {
    const now = view({ [cli]: entry }, cli)!;
    if (!now.accounts.find((a) => a.id === now.defaultAccount)?.ready) entry.default = id;
  }
  const names = (seen: CliEntry | null, but?: string) => (seen?.accounts ?? []).filter((a) => a.id !== but).map((a) => a.name);

  function canRemove(cli: CliProviderId, id: string) {
    const seen = view(readAll(), cli);
    if (!seen?.accounts.some((a) => a.id === id)) throw new Error(tr("That login no longer exists."));
    if (cli === "claude" && id === MAIN_ACCOUNT) throw new Error(tr("The Claude login of this Mac cannot be removed."));
    if (seen.defaultAccount === id && seen.accounts.length > 1) {
      throw new Error(tr("This is the default. Make another one the default first; only the last one can be removed like this."));
    }
  }

  // Only the folder of this one login, and only when it really lies inside the accounts folder.
  function removeFolder(cli: CliProviderId, id: string) {
    if (id === MAIN_ACCOUNT) return; // the login of this Mac is never touched
    let real: string;
    let base: string;
    try {
      real = fs.realpathSync(accountDir(cli, id, root));
      base = fs.realpathSync(root);
    } catch {
      return; // already gone
    }
    if (real === path.join(base, BIN[cli], id)) fs.rmSync(real, { recursive: true, force: true });
  }

  return {
    root,
    info: (cli) => view(readAll(), cli),
    get(cli, id) {
      const e = view(readAll(), cli);
      return e?.accounts.find((a) => a.id === (id ?? e.defaultAccount)) ?? null;
    },
    connect(cli) {
      change(cli, (entry, seen) => {
        if (cli !== "claude" && !seen?.accounts.some((a) => a.id === MAIN_ACCOUNT)) {
          const name = names(seen).some((n) => n.toLowerCase() === "this mac") ? freeName(mark("This Mac"), names(seen)) : mark("This Mac");
          entry.accounts.push({ id: MAIN_ACCOUNT, name, ready: true });
        } else if (cli !== "claude") stored(entry, seen, MAIN_ACCOUNT).ready = true;
        adopt(entry, cli, MAIN_ACCOUNT);
      });
    },
    add(cli, name, o = {}) {
      return change(cli, (entry, seen) => {
        const label = name === undefined ? freeName(mark("Account"), names(seen)) : cleanName(name, names(seen));
        const id = randomBytes(4).toString("hex");
        for (const dir of [root, path.join(root, BIN[cli]), accountDir(cli, id, root)]) {
          fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
          fs.chmodSync(dir, 0o700);
        }
        if (cli === "opencode-cli") for (const sub of ["data", "state"]) fs.mkdirSync(path.join(accountDir(cli, id, root), sub), { mode: 0o700 });
        entry.accounts.push({ id, name: label, ready: false, ...(o.hadMain && { hadMain: true }) });
        return id;
      });
    },
    markReady(cli, id, ready = true) {
      change(cli, (entry, seen) => {
        stored(entry, seen, id).ready = ready;
        if (ready) adopt(entry, cli, id);
      });
    },
    rename(cli, id, name) {
      change(cli, (entry, seen) => {
        const rec = stored(entry, seen, id);
        rec.name = cleanName(name, names(seen, id));
      });
    },
    setDefault(cli, id) {
      change(cli, (entry, seen) => {
        if (!seen?.accounts.some((a) => a.id === id)) throw new Error(tr("That login no longer exists."));
        if (!seen.accounts.find((a) => a.id === id)!.ready) throw new Error(tr("Check this login first."));
        entry.default = id;
      });
    },
    canRemove,
    remove(cli, id) {
      change(cli, (entry) => {
        canRemove(cli, id); // under the lock, or another window can make it the default in between
        removeFolder(cli, id);
        entry.accounts = entry.accounts.filter((a) => !isObject(a) || a.id !== id);
        if (entry.default === id) delete entry.default;
      });
    },
  };
}

export const cliStore = createCliStore();

export interface ClaudeStatus {
  loggedIn: boolean;
  configDirectory?: string | null;
  identity?: string | null; // e-mail and organisation: compared in memory only, never stored or logged
  who?: string | null;
}

export type LoginCheck = { ok: true; who?: string } | { ok: false; error: string };

const real = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

export const sameFolder = (a: string, b: string) => real(a) === real(b);

export async function checkLogin(cli: CliProviderId, id: string, o: { store: CliStore; claudeStatus?: (id: string) => Promise<ClaudeStatus> }): Promise<LoginCheck> {
  const name = CLI_NAMES[cli];
  if (!cliBin(cli)) return { ok: false, error: tr("{name} is not installed.", { name }) };
  if (cli === "codex-cli") {
    // The output can hold part of a key, so only the exit code counts.
    const res = await runCli(cli, id, ["login", "status", ...codexStoreArgs(id)], { root: o.store.root });
    return res.code === 0 ? { ok: true } : { ok: false, error: tr("Codex is not logged in here.") };
  }
  if (cli === "opencode-cli") {
    const res = await runCli(cli, id, ["auth", "list", "--standalone"], { root: o.store.root });
    const lines = res.stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
    return res.code === 0 && lines.some((l) => !/^no authenticated/i.test(l)) ? { ok: true } : { ok: false, error: tr("OpenCode is not logged in here.") };
  }

  if (!o.claudeStatus) return { ok: false, error: tr("Claude cannot be checked here.") };
  const status = await o.claudeStatus(id);
  if (!status.loggedIn) return { ok: false, error: tr("Claude is not logged in here.") };
  const who = status.who ?? undefined;
  if (id === MAIN_ACCOUNT) return { ok: true, ...(who && { who }) };
  if (!status.configDirectory || !sameFolder(status.configDirectory, accountDir(cli, id, o.store.root))) {
    return { ok: false, error: tr("Claude answered for another folder, so this login is not separate.") };
  }
  if (!status.identity) return { ok: false, error: tr("Claude did not say which account this is.") };
  const entry = o.store.info(cli)!;
  const hadMain = entry.accounts.find((a) => a.id === id)?.hadMain === true;
  for (const other of entry.accounts.filter((a) => a.id !== id)) {
    const s = await o.claudeStatus(other.id);
    if (other.id === MAIN_ACCOUNT && hadMain && !s.loggedIn) return { ok: false, error: tr("The Claude login of this Mac stopped working. Log in there again first.") };
    if (s.loggedIn && s.identity === status.identity) return { ok: false, error: tr("This is the same account as {name}.", { name: other.name }) };
  }
  return { ok: true, ...(who && { who }) };
}

export function parseCodexModels(stdout: string): ProviderModel[] {
  try {
    const list = (JSON.parse(stdout) as { models?: { slug?: unknown; display_name?: unknown; visibility?: unknown }[] }).models ?? [];
    return list.flatMap((m) => (m.visibility === "list" && typeof m.slug === "string" && parseApiModel(`api:x/${m.slug}`) ? [{ id: m.slug, name: typeof m.display_name === "string" ? m.display_name : m.slug }] : []));
  } catch {
    return [];
  }
}
export const parseOpencodeModels = (stdout: string): ProviderModel[] =>
  stdout.split("\n").map((l) => l.trim()).filter((l) => l.includes("/") && !/\s/.test(l) && parseApiModel(`api:x/${l}`)).map((l) => ({ id: l, name: l }));

const g = globalThis as unknown as { __ohCliModels?: Map<string, { at: number; models: Promise<ProviderModel[]> }> };
const modelCache = (g.__ohCliModels ??= new Map());
const RETRY_MS = 60_000;
export const forgetModels = (cli: CliProviderId, id: string, root = ACCOUNTS_DIR) => void modelCache.delete(accountDir(cli, id, root));

// Cached per login until it is refreshed: asking starts the program. An empty answer is asked again after a minute.
export function listCliModels(cli: "codex-cli" | "opencode-cli", id: string, root = ACCOUNTS_DIR): Promise<ProviderModel[]> {
  const key = accountDir(cli, id, root);
  const hit = modelCache.get(key);
  if (hit && (!hit.at || Date.now() - hit.at < RETRY_MS)) return hit.models;
  const args = cli === "codex-cli" ? ["debug", "models", ...codexStoreArgs(id)] : ["models", "--standalone"];
  const entry = {
    at: 0, // 0: being asked, or a good answer
    models: runCli(cli, id, args, { root, timeoutMs: 30_000 }).then((res) => {
      const models = res.code === 0 ? (cli === "codex-cli" ? parseCodexModels : parseOpencodeModels)(res.stdout) : [];
      if (!models.length) entry.at = Date.now();
      return models;
    }),
  };
  modelCache.set(key, entry);
  return entry.models;
}
