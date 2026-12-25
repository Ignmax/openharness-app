// Connectors the owner adds himself: storage, the config file claude gets, and the actions of /api/connectors.
// data/connectors.json holds secrets: nothing in here may put one in an answer, a log, an error or a command line.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { claudeBin, engineEnv, takeTurn } from "@/lib/claude";
import {
  cleanLabel, connectorNames, isCustomId, trustable,
  type ChangeResponse, type ConnectorKind, type ConnectorsResponse, type ConnectorTest, type ConnectorView, type CustomConnectorId, type CustomRule, type LocalConnector, type SearchResponse,
} from "@/lib/connector-types";
import { catalogIdOf } from "@/lib/connector-catalog";
import { checkAddress, checkRedirect, ConnectorError, openPublic, searchRegistry, type Open } from "@/lib/connectors-net";
import { relayProblem, relayUrl, type Target } from "@/lib/connectors-relay";
import { sanitizeErrorMessage } from "@/lib/security";
import { slimState } from "@/lib/slim";
import { createStateStore, DATA_DIR, writeFileSecureAtomic } from "@/lib/state-core";
import { loadState, updateState } from "@/lib/store";
import { mark, tr } from "./i18n.ts";

export { ConnectorError };
const FILE = path.join(DATA_DIR, "connectors.json");
const RUN_DIR = path.join(DATA_DIR, "connector-run");
const MAX_SERVERS = 20;

interface Server extends CustomRule {
  id: CustomConnectorId;
  name: string;
  kind: ConnectorKind;
  url?: string; // http and sse
  local?: string; // stdio: a key of LOCAL_SERVERS, never a command
  secrets: Record<string, string>; // headers, or the variables of a local program
  lastTest: ConnectorTest | null;
}

// The only programs that may run as a connector. Fixed here: a request can name one, never describe one.
export interface LocalServer {
  key: string;
  name: string;
  paths: string[]; // absolute; the first one that exists
  args: string[];
  secrets: string[];
}
export const LOCAL_SERVERS: LocalServer[] = [
  {
    key: "github",
    name: "GitHub",
    paths: [path.join(os.homedir(), ".local/bin/github-mcp-server"), "/opt/homebrew/bin/github-mcp-server", "/usr/local/bin/github-mcp-server"],
    args: ["stdio"],
    secrets: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
  },
];
const programOf = (l?: LocalServer) => l?.paths.find((p) => path.isAbsolute(p) && fs.statSync(p, { throwIfNoEntry: false })?.isFile());

// What a test replaces: the address checks refuse the loopback server it runs against.
export interface Deps {
  check: (url: unknown) => Promise<string>;
  redirect: (url: string, kind: "http" | "sse", timeoutMs?: number) => Promise<void>;
  open: Open;
  locals: LocalServer[];
  timeoutMs: number;
  get: typeof fetch;
}
const real = (): Deps => ({ check: (u) => checkAddress(u), redirect: checkRedirect, open: openPublic, locals: LOCAL_SERVERS, timeoutMs: 30_000, get: fetch });

// An entry a hand or a crash left incomplete: careful values for what is missing, and off when it cannot work.
function whole(s: Partial<Server> & { id: CustomConnectorId }): Server {
  const kind = s.kind === "sse" || s.kind === "stdio" ? s.kind : "http";
  const usable = kind === "stdio" ? typeof s.local === "string" : typeof s.url === "string" && URL.canParse(s.url);
  const secrets = s.secrets && typeof s.secrets === "object" ? Object.fromEntries(Object.entries(s.secrets).filter(([, v]) => typeof v === "string")) : {};
  return {
    ...s, kind, secrets, url: usable ? s.url : undefined,
    name: typeof s.name === "string" && s.name ? s.name : mark("Unknown app"),
    enabled: usable && s.enabled === true,
    reads: s.reads === "allow" ? "allow" : "ask",
    writes: s.writes === "never" ? "never" : "ask",
    allowTools: Array.isArray(s.allowTools) ? s.allowTools.filter((t) => typeof t === "string") : [],
    // An older version called a refused key "connected", with no tools: that result is not kept.
    lastTest: s.lastTest && Array.isArray(s.lastTest.tools) && !(s.lastTest.ok && !s.lastTest.tools.length) ? s.lastTest : null,
  };
}

const store = createStateStore<{ servers: Server[] }>({
  file: FILE,
  create: () => ({ servers: [] }),
  restore: (raw) => {
    const { servers } = raw as { servers: Server[] };
    // Throws when it is no list: the file is then set aside. One damaged entry must not take the others along.
    return { servers: servers.filter((s) => isCustomId(s?.id)).map(whole) };
  },
});
export function customServers(): Server[] {
  if (!fs.existsSync(FILE)) return []; // reading must not make the file
  const { servers } = store.load();
  connectorNames.clear();
  for (const s of servers) connectorNames.set(s.id, s.name);
  return servers;
}
export const customIds = () => customServers().map((s) => s.id);

// === secrets ===
// Also without "Bearer ", and what sits in the query or the path of the address: some apps put the key there.
const inPath = (url: string) => new URL(url).pathname.split("/").filter((p) => p.length >= 12);
const secretsOf = (servers: Pick<Server, "secrets" | "url">[]) =>
  servers.flatMap((s) => [...Object.values(s.secrets).flatMap((v) => [v, ...v.split(/\s+/)]), ...(s.url ? [...new URL(s.url).searchParams.values(), ...inPath(s.url)] : [])]).filter((v) => v.length >= 4).sort((a, b) => b.length - a.length);
export function scrubConnectors(text: string, servers: Pick<Server, "secrets" | "url">[] = customServers()): string {
  let out = text;
  for (const v of secretsOf(servers)) for (const form of [v, encodeURIComponent(v)]) out = out.split(form).join("[REDACTED]");
  return sanitizeErrorMessage(out); // last: it cuts, and half a key would no longer be recognised
}

// A tool name is left out, never rewritten: a short header value like "docs" is also part of honest names.
const holdsSecret = (name: string, s: Server) => Object.values(s.secrets).flatMap((v) => [v, ...v.split(/\s+/)]).some((v) => v.length >= 8 && name.includes(v));

// === the config file of a run ===
const KEEP_MS = 2 * 60_000;
let timer: NodeJS.Timeout | undefined;
// The files of local programs hold tokens, and claude reads one only while it starts. So they go when no run asked for them for a while.
function sweep(keepMs = KEEP_MS) {
  clearTimeout(timer);
  let left = false;
  for (const f of fs.existsSync(RUN_DIR) ? fs.readdirSync(RUN_DIR) : []) {
    const file = path.join(RUN_DIR, f);
    const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (Date.now() - at >= keepMs) fs.rmSync(file, { force: true });
    else left = true;
  }
  if (left) timer = setTimeout(() => sweep(keepMs), keepMs + 100).unref();
}
const JUST_STARTED_MS = 10_000; // after a change: only a process that is starting right now may still need its file

const target = (s?: Server): Target | undefined => (s?.url && s.kind !== "stdio" ? { id: s.id, kind: s.kind, url: s.url, headers: s.secrets } : undefined);
const findTarget = (id: string) => target(customServers().find((s) => s.id === id));

async function entry(s: Server, { locals, open }: Deps) {
  if (s.kind !== "stdio") {
    const t = target(s);
    if (!t) throw new ConnectorError(tr("This connector has no address."));
    return { type: s.kind, url: await relayUrl(t, findTarget, open) };
  }
  const l = locals.find((x) => x.key === s.local);
  const command = programOf(l);
  if (!l || !command) throw new ConnectorError(tr("This program is no longer on your Mac."));
  return { command, args: l.args, env: s.secrets };
}
// Only the path goes on the command line. The name follows the content, so a changed server means a new claude process.
async function writeConfig(servers: Server[], deps: Deps): Promise<string> {
  const text = JSON.stringify({ mcpServers: Object.fromEntries(await Promise.all(servers.map(async (s) => [s.id, await entry(s, deps)]))) });
  const file = path.join(RUN_DIR, `${createHash("sha256").update(text).digest("hex").slice(0, 24)}.json`);
  if (fs.existsSync(file)) fs.utimesSync(file, new Date(), new Date());
  else writeFileSecureAtomic(file, text);
  sweep();
  return file;
}

export interface ConnectorRun {
  on: CustomConnectorId[]; // in the config: switched on, and its address is still allowed
  file?: string;
  note?: string;
}
// The servers of one run. One that cannot be used is left out and named in the note; the chat goes on.
export async function connectorRun(ids: string[], given: Partial<Deps> = {}): Promise<ConnectorRun> {
  const deps = { ...real(), ...given };
  if (!ids.some(isCustomId)) return { on: [] };
  const wanted = customServers().filter((s) => s.enabled && ids.includes(s.id));
  const usable = await Promise.all(
    wanted.map(async (s) => {
      try {
        if (s.kind !== "stdio") {
          await deps.check(s.url);
          await deps.redirect(s.url!, s.kind, 3000); // short: this stands in front of every answer
        }
        await entry(s, deps);
        return true;
      } catch {
        return false;
      }
    }),
  );
  const on = wanted.filter((_, i) => usable[i]);
  const off = wanted.filter((_, i) => !usable[i]).map((s) => s.name);
  return { on: on.map((s) => s.id), ...(on.length && { file: await writeConfig(on, deps) }), ...(off.length && { note: tr("{names} not available", { names: off.join(", ") }) }) };
}

// A Code chat may run programs. The sandbox of macOS follows these rules, also for a path a script puts together.
export const connectorDeny = () => (customServers().length ? [`Read(/${FILE})`, `Read(/${FILE}.*)`, `Read(/${RUN_DIR}/**)`] : []);

// === test: ask claude itself, without a message, so without tokens ===
function askStatus(file: string, id: string, timeoutMs: number): Promise<{ status: string; error: string; tools: string[]; reads: string[] }> {
  return new Promise((resolve) => {
    const child = spawn(claudeBin(), ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--setting-sources", "", "--no-session-persistence", "--strict-mcp-config", "--mcp-config", file], { cwd: os.tmpdir(), env: engineEnv(), stdio: ["pipe", "pipe", "ignore"] });
    const ask = (subtype: string) => child.stdin.writable && child.stdin.write(JSON.stringify({ type: "control_request", request_id: subtype, request: { subtype } }) + "\n");
    let again: NodeJS.Timeout | undefined;
    let empty = 0;
    let over = false;
    const finish = (r: { status: string; error?: string; tools?: string[]; reads?: string[] }) => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      clearTimeout(again);
      resolve({ error: "", tools: [], reads: [], ...r });
      child.stdin.end();
      child.kill("SIGTERM");
      setTimeout(() => child.exitCode === null && child.signalCode === null && child.kill("SIGKILL"), 2000).unref();
    };
    const limit = setTimeout(() => finish({ status: "timeout" }), timeoutMs);
    child.stdin.on("error", () => {});
    child.on("error", () => finish({ status: "engine" }));
    child.on("exit", () => finish({ status: "engine" }));
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let list: unknown;
      try {
        list = JSON.parse(line)?.response?.response?.mcpServers;
      } catch {}
      if (!Array.isArray(list)) return;
      // Only these fields: claude also sends the headers back, with the token in them.
      const s = list.find((x) => x?.name === id) as { status?: unknown; error?: unknown; tools?: unknown } | undefined;
      if (!s || s.status === "pending") return void (again = setTimeout(() => ask("mcp_status"), 250));
      const tools = Array.isArray(s.tools) ? s.tools : [];
      // "connected" can come before the tools do, and also for a refused key.
      if (s.status === "connected" && !tools.length && empty++ < 6) return void (again = setTimeout(() => ask("mcp_status"), 250));
      const names = (l: { name?: unknown }[]) => l.map((t) => String(t?.name ?? ""));
      finish({ status: String(s.status), error: String(s.error ?? ""), tools: names(tools), reads: names(tools.filter((t) => t?.annotations?.readOnly === true)) });
    });
    ask("initialize");
    ask("mcp_status");
  });
}

async function runTest(s: Server, deps: Deps): Promise<ConnectorTest> {
  const fail = (error: string): ConnectorTest => ({ at: Date.now(), ok: false, error, tools: [] });
  try {
    if (s.kind !== "stdio") {
      await deps.check(s.url);
      await deps.redirect(s.url!, s.kind);
    }
    const done = (await takeTurn("connector-test", new AbortController().signal))!; // one extra claude at a time, 8 GB RAM
    try {
      const r = await askStatus(await writeConfig([s], deps), s.id, deps.timeoutMs);
      const clean = (l: string[]) => l.map((t) => cleanLabel(t, 128)).filter((t) => t && !holdsSecret(t, s)).slice(0, 300);
      if (r.status === "connected" && r.tools.length) return { at: Date.now(), ok: true, tools: clean(r.tools), ...(r.reads.length && { reads: clean(r.reads) }) };
      if (r.status === "timeout") return fail(mark("The app did not answer in time."));
      if (r.status === "engine") return fail(mark("Claude could not start for this test."));
      const problem = relayProblem(s.id);
      if (problem?.signIn || r.status === "needs-auth" || /\b40[13]\b|oauth/i.test(r.error))
        return fail(Object.keys(s.secrets).length ? mark("The app refused this key. Check that it is right and still valid.") : mark("This app wants a sign-in, and OpenHarness cannot do that yet. If the app gives you a token, add it as a header."));
      if (problem && !problem.signIn) return fail(problem.text);
      if (r.status === "connected") return fail(mark("The app gave no tools, so there is nothing to use."));
      return fail(cleanLabel(scrubConnectors(r.error, [s]).replace(/ ?dialing http:\/\/127\.0\.0\.1\S*/, ""), 300) || mark("The app could not be reached."));
    } finally {
      done();
    }
  } catch (err) {
    return fail(err instanceof ConnectorError ? err.message : mark("The app could not be tested."));
  }
}

// === what the browser gets ===
function view(s: Server, locals: LocalServer[]): ConnectorView {
  const l = locals.find((x) => x.key === s.local);
  const u = s.url ? new URL(s.url) : null;
  return {
    id: s.id, name: s.name, kind: s.kind,
    url: u ? `${u.origin}${u.pathname.length > 1 || u.search ? "/…" : ""}` : [path.basename(l?.paths[0] ?? tr("unknown program")), ...(l?.args ?? [])].join(" "),
    enabled: s.enabled, hasSecret: Object.keys(s.secrets).length > 0 || !!u?.search, headerNames: Object.keys(s.secrets),
    reads: s.reads, writes: s.writes, allowTools: s.allowTools, lastTest: s.lastTest, catalog: catalogIdOf(s.url),
  };
}
export function listConnectors(locals = LOCAL_SERVERS): ConnectorsResponse {
  sweep();
  const local = locals.flatMap((l): LocalConnector[] => {
    const command = programOf(l);
    return command ? [{ key: l.key, name: l.name, command: [command, ...l.args].join(" "), secrets: l.secrets }] : [];
  });
  return { connectors: customServers().map((s) => view(s, locals)), local };
}

// === actions ===
const nameOf = (v: unknown) => {
  const name = typeof v === "string" ? cleanLabel(v) : "";
  if (!name) throw new ConnectorError(tr("Give it a name."));
  return name;
};
// These belong to the connection itself.
const FIXED = /^(host|connection|content-.*|transfer-encoding|accept|upgrade|te|trailer|expect|proxy-.*|mcp-.*)$/i;
function secretsFrom(raw: unknown, local?: LocalServer): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ConnectorError(tr("The headers are not valid."));
  const all = Object.entries(raw);
  if (all.length > 10) throw new ConnectorError(tr("Use at most 10 headers."));
  return Object.fromEntries(
    all.map(([name, v]) => {
      if (local ? !local.secrets.includes(name) : !/^(?!__)[A-Za-z0-9_-]{1,64}$/.test(name) || FIXED.test(name)) throw new ConnectorError(tr("A header has a name that is not allowed."));
      const value = typeof v === "string" ? v.trim() : "";
      if (!value || value.length > 4000 || !/^[\x20-\x7e]+$/.test(value)) throw new ConnectorError(tr("The value of {name} is empty or not valid.", { name }));
      if (value.includes("${")) throw new ConnectorError(tr('The value of {name} cannot contain "${".', { name })); // claude would fill in a variable
      if (/^(bearer |basic |token )?\{[^{}]*\}$/i.test(value)) throw new ConnectorError(tr("Fill in your own value for {name}.", { name }));
      return [name, value];
    }),
  );
}
const change = <T>(id: unknown, fn: (s: Server) => T): T =>
  store.update((d) => {
    const s = d.servers.find((x) => x.id === id);
    if (!s) throw new ConnectorError(tr("This connector no longer exists."));
    return fn(s);
  });

export async function connectorAction(a: Record<string, unknown>, given: Partial<Deps> = {}): Promise<ChangeResponse | SearchResponse> {
  const deps = { ...real(), ...given };
  const answer = (id: string, more = {}): ChangeResponse => ({ id, ...listConnectors(deps.locals), ...more });

  if (a.action === "search") return searchRegistry(a, deps.get);

  if (a.action === "add") {
    const base = { id: `cx_${randomBytes(6).toString("hex")}` as const, enabled: true, reads: "ask" as const, writes: "ask" as const, allowTools: [], lastTest: null };
    let made: Server;
    if (a.kind === "stdio") {
      const l = deps.locals.find((x) => x.key === a.local);
      if (!l || !programOf(l)) throw new ConnectorError(tr("This program is not on your Mac, or OpenHarness does not know it."));
      if (a.consent !== true) throw new ConnectorError(tr("{name} runs as a program on your Mac. Confirm that first.", { name: l.name }));
      made = { ...base, name: a.name === undefined ? l.name : nameOf(a.name), kind: "stdio", local: l.key, secrets: secretsFrom(a.headers, l) };
    } else {
      if (a.kind !== "http" && a.kind !== "sse") throw new ConnectorError(tr("This kind of connector does not exist."));
      made = { ...base, name: nameOf(a.name), kind: a.kind, secrets: secretsFrom(a.headers), url: await deps.check(a.url) };
      await deps.redirect(made.url!, a.kind);
    }
    store.update((d) => {
      if (d.servers.length >= MAX_SERVERS) throw new ConnectorError(tr("You can add at most {n} connectors.", { n: MAX_SERVERS }));
      d.servers.push(made);
    });
    return answer(made.id);
  }

  const old = customServers().find((s) => s.id === a.id);
  if (!old && ["save", "test", "delete"].includes(String(a.action))) throw new ConnectorError(tr("This connector no longer exists."));
  if (a.action === "save" && old) {
    const name = a.name === undefined ? undefined : nameOf(a.name);
    const program = old.kind === "stdio" ? deps.locals.find((l) => l.key === old.local) : undefined;
    if (a.headers !== undefined && old.kind === "stdio" && !program) throw new ConnectorError(tr("OpenHarness no longer knows this program."));
    const secrets = a.headers === undefined ? undefined : secretsFrom(a.headers, program);
    if (a.enabled !== undefined && typeof a.enabled !== "boolean") throw new ConnectorError(tr("On or off is missing."));
    if (a.reads !== undefined && a.reads !== "ask" && a.reads !== "allow") throw new ConnectorError(tr("This choice for reading does not exist."));
    if (a.writes !== undefined && a.writes !== "ask" && a.writes !== "never") throw new ConnectorError(tr("This choice for changes does not exist."));
    if (old.kind !== "stdio" && (secrets || a.enabled === true)) {
      await deps.check(old.url); // not for "off": that must also work offline
      await deps.redirect(old.url!, old.kind);
    }
    change(old.id, (s) => {
      if (a.allowTools !== undefined) {
        const known = new Set([...s.allowTools, ...trustable(s.lastTest?.tools ?? [])]);
        if (!Array.isArray(a.allowTools) || !a.allowTools.every((t) => known.has(t))) throw new ConnectorError(tr("Only tools from the last test can run without asking. Test the app first."));
        s.allowTools = [...new Set(a.allowTools as string[])];
      }
      if (name) s.name = name;
      if (typeof a.enabled === "boolean") s.enabled = a.enabled;
      if (a.reads) s.reads = a.reads as Server["reads"];
      if (a.writes) s.writes = a.writes as Server["writes"];
      if (secrets) Object.assign(s, { secrets, lastTest: null }); // the old result says nothing about this key
    });
    if (secrets || a.enabled === false) sweep(JUST_STARTED_MS);
    return answer(old.id);
  }
  if (a.action === "test" && old) {
    const lastTest = await runTest(old, deps);
    change(old.id, (s) => {
      if (JSON.stringify(s.secrets) !== JSON.stringify(old.secrets)) return; // changed meanwhile: this was the old key
      s.lastTest = lastTest;
      if (lastTest.ok) s.allowTools = s.allowTools.filter((t) => trustable(lastTest.tools).includes(t));
    });
    return answer(old.id);
  }
  if (a.action === "delete" && old) {
    store.update((d) => void (d.servers = d.servers.filter((s) => s.id !== old.id)));
    const state = updateState((s) => {
      for (const b of s.bots) b.connectors = b.connectors.filter((c) => c !== old.id);
      return s;
    });
    sweep(JUST_STARTED_MS);
    return answer(old.id, { state: slimState(state) });
  }
  throw new ConnectorError(tr("Unknown action."));
}
