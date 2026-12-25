import { stopThread } from "./run-live";
import { isCustomTool } from "./connector-types";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  activityText,
  allowReply,
  buildClaudeArgs,
  controlError,
  controlReply,
  denyReply,
  effortLine,
  spawnKey,
  withContext,
  withSkills,
  hookAsk,
  hookDeny,
  initLine,
  parseClaudeLine,
  turnCost,
  DEFAULT_EFFORT,
  userLine,
  type EngineEvent,
} from "@/lib/claude-stream";
import { accountEnv } from "@/lib/cli-accounts";
import { MAIN_ACCOUNT } from "@/lib/models";
import { hardBlockReason } from "@/lib/guard";
import { readsOwnData } from "@/lib/permissions";
import { keepAwake } from "@/lib/keep-awake";
import { ensureLocal } from "@/lib/local-context";
import { tr } from "@/lib/i18n";

const MAX_RUN_MS = 10 * 60 * 1000;
const STALL_MS = 90 * 1000; // no output line for this long: probably stuck on a file that is only in iCloud
const IDLE_MS = 3 * 60 * 1000; // a warm process with no new message for this long exits
const MAX_WARM = 2; // ~250-350 MB RSS each on 8 GB RAM
const AUTH_CACHE_MS = 60 * 1000;

// `next start` may run without ~/.local/bin on PATH (e.g. started from Finder later).
export function claudeBin(): string {
  const local = path.join(os.homedir(), ".local", "bin", "claude");
  return fs.existsSync(local) ? local : "claude";
}

// Subscription login only: never let an API key from the environment switch billing to API credits.
// claude.ai connectors stay off unless the profile needs them (planning: Google Agenda).
export function engineEnv(o: { connectors?: boolean; custom?: boolean; gitOff?: boolean; account?: string } = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // claude finds its keychain login via USER; a bare environment (measured 19-12) without it means "not logged in".
  if (!env.USER) env.USER = os.userInfo().username;
  if (!env.LOGNAME) env.LOGNAME = env.USER;
  if (o.connectors) delete env.ENABLE_CLAUDEAI_MCP_SERVERS;
  else env.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
  // -p connects MCP servers in the background, so the first turn started without Google Agenda (measured 19-12). A server
  // that does not answer holds the start up for 5 seconds at most (measured 24-12).
  if (o.connectors || o.custom) env.MCP_CONNECTION_NONBLOCKING = "false";
  // A GIT_DIR that does not exist makes every git call fail fast instead of pulling .git from iCloud.
  if (o.gitOff) env.GIT_DIR = path.join(os.tmpdir(), "kompas-geen-git");
  // Weight nobody uses here, in a project chat about a quarter of the first call: OpenHarness has its own memory, and a
  // commit or push gets a card (measured 23-12: 13,000 and 8,000 characters).
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  env.CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS = "1";
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.FREELLMAPI_KEY; // claude and its tools have no use for it
  // Another login is only another config folder. A token from our environment would answer instead of it.
  if (o.account && o.account !== MAIN_ACCOUNT) {
    Object.assign(env, accountEnv("claude", o.account));
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
  }
  return env;
}

export interface AuthStatus {
  loggedIn: boolean;
  authMethod: string | null;
  expiresAt: string | null;
  error?: string;
  configDirectory?: string | null;
  identity?: string | null; // e-mail and organisation, to tell logins apart: kept in memory only
  who?: string | null;
}

// globalThis: Next loads this module once per route, and dev reloads it.
const shared = globalThis as unknown as { __ohAuthBy?: Map<string, { at: number; value: AuthStatus }>; __ohLines?: Map<string, (() => void)[]> };
const auths = () => (shared.__ohAuthBy ??= new Map());

// `claude auth status` costs no model call, so this check uses no plan limit. It takes up to a second, so while
// logged in the cached answer is used at once and refreshed behind it.
export async function getAuthStatus(force = false, account: string = MAIN_ACCOUNT): Promise<AuthStatus> {
  const cached = auths().get(account);
  if (!force && cached) {
    const fresh = Date.now() - cached.at < AUTH_CACHE_MS;
    if (!fresh && cached.value.loggedIn) {
      cached.at = Date.now(); // one refresh at a time
      void refreshAuth(account);
    }
    if (fresh || cached.value.loggedIn) return cached.value;
  }
  return refreshAuth(account);
}

async function refreshAuth(account: string): Promise<AuthStatus> {
  const first = await readAuthStatus(account);
  // One retry: the keychain read sometimes says "not logged in" once (seen 19-12) while the login is fine.
  const value = first.loggedIn ? first : await readAuthStatus(account);
  auths().set(account, { at: Date.now(), value });
  return value;
}

function readAuthStatus(account: string): Promise<AuthStatus> {
  return new Promise((resolve) => {
    execFile(claudeBin(), ["auth", "status", "--json"], { timeout: 15_000, env: engineEnv({ account }) }, (err, stdout) => {
      let value: AuthStatus;
      try {
        const d = JSON.parse(stdout);
        value = {
          loggedIn: d.loggedIn === true,
          authMethod: typeof d.authMethod === "string" ? d.authMethod : null,
          expiresAt: typeof d.loginExpiresAt === "string" ? d.loginExpiresAt : null,
          configDirectory: typeof d.configDirectory === "string" ? d.configDirectory : null,
          identity: typeof d.email === "string" && d.email ? `${d.email} ${typeof d.orgId === "string" ? d.orgId : ""}` : null,
          who: typeof d.email === "string" && d.email ? d.email : typeof d.subscriptionType === "string" ? d.subscriptionType : null,
        };
      } catch {
        value = { loggedIn: false, authMethod: null, expiresAt: null, error: err ? tr("claude not found or it gave an error") : tr("unreadable answer") };
      }
      resolve(value);
    });
  });
}

export interface RunResult {
  limited?: boolean; // the plan limit of the login was reached
  apiStatus?: number | null;
  sessionId: string | null;
  text: string;
  isError: boolean;
  stopped: boolean;
  costUsd: number | null;
  model: string | null;
  contextTokens: number | null;
  contextWindow: number | null;
  errorDetail: string | null;
  stalled: boolean;
  warm: boolean; // answered by an already running process
}

// One answer per chat ("chat:<id>") and one Claude run at a time ("engine", 8 GB RAM). The rest waits in line, first
// come first served.
const lines = () => (shared.__ohLines ??= new Map());
export const isBusy = (key: string) => lines().has(key);
export const isEngineBusy = () => isBusy("engine");
// Resolves with the release when it is this turn, or with null when `signal` (Stop) ends the wait.
export function takeTurn(key: string, signal: AbortSignal): Promise<(() => void) | null> {
  if (signal.aborted) return Promise.resolve(null);
  const line = lines().get(key) ?? [];
  lines().set(key, line);
  return new Promise((resolve) => {
    const leave = () => {
      const i = line.indexOf(turn);
      if (i < 0) return;
      line.splice(i, 1);
      if (!line.length) lines().delete(key);
      else if (i === 0) line[0]();
    };
    const quit = () => {
      leave();
      resolve(null);
    };
    const turn = () => {
      signal.removeEventListener("abort", quit);
      resolve(leave);
    };
    signal.addEventListener("abort", quit, { once: true });
    line.push(turn);
    if (line.length === 1) turn();
  });
}

export interface ToolRequest {
  toolName: string;
  input: Record<string, unknown>;
  cwd: string; // where it runs now: claude keeps a `cd`
  root?: string; // the folder claude was started in
}

export interface RunOpts {
  threadId: string;
  prompt: string;
  model?: string;
  effort?: string;
  resume?: string | null;
  profileArgs?: string[];
  autocompact?: string; // tokens; left out = claude decides
  account?: string; // the Claude login; left out = the one of this Mac
  incognito?: boolean; // --no-session-persistence: no transcript written to disk
  replay?: string; // earlier messages, given to a new process when nothing can be resumed
  cwd?: string;
  connectors?: boolean; // the ones of claude.ai
  custom?: boolean; // servers the owner added himself, in the config file of profileArgs
  gitOff?: boolean;
  signal: AbortSignal;
  context?: Record<string, string>; // facts and notes that may change, sent along only when this process has not had them
  keepAwake?: boolean;
  skills?: string; // instructions that fit this message, sent once per process
  onActivity?: (text: string, sub: boolean) => void;
  onEvent: (e: EngineEvent) => void;
  // A tool call that needs permission. Without this handler every such call is denied.
  onPermission?: (req: ToolRequest) => Promise<{ allow: boolean; message: string; input?: Record<string, unknown> }>;
  onBlocked?: (req: ToolRequest & { reason: string }) => void;
}

// One turn = one user message on a (warm) claude process. Everything per-turn lives here, so a warm
// process always answers cards, hooks and events for the message that is running now.
interface Turn {
  opts: RunOpts;
  text: string;
  final: Extract<EngineEvent, { kind: "result" }> | null;
  stopped: boolean;
  stalled: boolean;
  limited?: boolean;
  open: Set<string>; // can_use_tool requests still waiting for the owner
  waiting: number; // open cards: no output while the owner decides is not a hang
  stallTimer?: NodeJS.Timeout;
  maxTimer?: NodeJS.Timeout;
  maxRemainingMs: number;
  maxArmedAt: number | null;
  done: (r: RunResult) => void;
}

interface Warm {
  key: string;
  threadId: string;
  account: string;
  child: ChildProcessWithoutNullStreams;
  cwd: string;
  cwds: Map<string, string>; // tool use id -> where its command runs, between the hook and the card
  sessionId: string | null;
  model: string | null; // from init: the main model, also when a helper model shows up in modelUsage
  costTotal: number; // total_cost_usd is cumulative per process
  turn: Turn | null;
  idle?: NodeJS.Timeout;
  stderr: string;
  spawnError: string | null;
  lastUsed: number;
  effort: string;
  context?: Record<string, string>;
  skills?: string;
}

// globalThis: dev hot reload must not lose track of running processes.
const g = globalThis as unknown as { __ohPool?: Map<string, Warm>; __ohExitHook?: boolean };
const pool: Map<string, Warm> = (g.__ohPool ??= new Map());
export const warmCount = () => pool.size;

// Only forget w itself: the thread may already have a newer process.
const drop = (w: Warm) => pool.get(w.threadId) === w && pool.delete(w.threadId);
function kill(w: Warm) {
  drop(w);
  clearTimeout(w.idle);
  if (w.child.exitCode !== null || w.child.signalCode !== null) return;
  w.child.kill("SIGTERM");
  setTimeout(() => w.child.exitCode === null && w.child.signalCode === null && w.child.kill("SIGKILL"), 3000).unref();
}
// Idle stop: close stdin (claude exits cleanly), SIGTERM as fallback.
function retire(w: Warm) {
  drop(w);
  clearTimeout(w.idle);
  w.child.stdin.end();
  setTimeout(() => kill(w), 5000).unref();
}
// The chat is removed or closed: its answers (also waiting ones) stop, and so does what was warmed for it.
export function stopWarm(threadId: string) {
  stopThread(threadId);
  for (const [id, w] of [...pool]) if (id === threadId || id.startsWith(`${threadId}:ask:`)) kill(w);
}
// A removed login leaves no process behind that still uses it.
export function stopAccount(account: string) {
  for (const w of [...pool.values()]) if (w.account === account && !w.turn) kill(w);
}
export function stopAllWarm() {
  for (const w of [...pool.values()]) kill(w);
}
if (!g.__ohExitHook) {
  g.__ohExitHook = true;
  // Quitting the app or the server must leave 0 claude processes behind.
  process.once("exit", () => {
    for (const w of pool.values()) if (w.child.exitCode === null) w.child.kill("SIGKILL");
  });
  for (const sig of ["SIGTERM", "SIGINT"] as const)
    process.once(sig, () => {
      stopAllWarm();
      process.exit(0);
    });
}

function spawnWarm(opts: RunOpts, key: string): Warm {
  const cwd = opts.cwd || process.cwd();
  const args = buildClaudeArgs({ model: opts.model, effort: opts.effort, resume: opts.resume, profileArgs: opts.profileArgs, autocompact: opts.autocompact, incognito: opts.incognito });
  const child = spawn(claudeBin(), args, {
    cwd,
    env: engineEnv({ connectors: opts.connectors, custom: opts.custom, gitOff: opts.gitOff, account: opts.account }),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const w: Warm = { key, threadId: opts.threadId, account: opts.account ?? MAIN_ACCOUNT, child, cwd, cwds: new Map(), sessionId: opts.resume ?? null, model: null, costTotal: 0, turn: null, stderr: "", spawnError: null, lastUsed: Date.now(), effort: opts.effort || DEFAULT_EFFORT };
  const write = (line: string) => {
    if (child.stdin.writable) child.stdin.write(line);
  };

  child.on("error", (err) => {
    w.spawnError = err.message;
    if (child.pid === undefined) onClose(); // never started: no "close" will follow
  });
  child.stdin.on("error", () => {}); // EPIPE when the process is already gone
  child.stderr.on("data", (b: Buffer) => {
    w.stderr = (w.stderr + b.toString()).slice(-2000);
  });
  write(initLine());

  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const t = w.turn;
    if (t) armStall(w, t);
    const ev = parseClaudeLine(line);
    if (ev.kind === "control") return handleControl(w, ev.requestId, ev.request);
    if (ev.kind === "init") {
      w.sessionId = ev.sessionId || w.sessionId;
      w.model = ev.model || w.model;
      if (t?.opts.connectors && ev.calendar !== "connected") console.warn(`[openharness] Google Calendar connector: ${ev.calendar ?? "not loaded"}`);
    }
    if (!t) return;
    if (ev.kind === "delta") t.text += ev.text;
    if (ev.kind === "limits" && ev.rejected) t.limited = true;
    if (ev.kind !== "ignore") t.opts.onEvent(ev);
    if (ev.kind === "result") {
      t.final = ev;
      w.sessionId = ev.sessionId || w.sessionId;
      endTurn(w, t);
      if (ev.isError) kill(w); // a failed process is not worth keeping warm
    }
  });

  function onClose() {
    drop(w);
    clearTimeout(w.idle);
    if (w.turn) endTurn(w, w.turn);
  }
  child.on("close", onClose);
  // A helper that keeps the pipes open would hold "close" back for ever.
  child.on("exit", () => setTimeout(onClose, 500).unref());
  return w;
}

function armStall(w: Warm, t: Turn) {
  clearTimeout(t.stallTimer);
  if (t.waiting) return;
  t.stallTimer = setTimeout(() => {
    t.stalled = true;
    stopTurn(w, t);
  }, STALL_MS);
}

// Cap active execution at MAX_RUN_MS without killing a turn that is peacefully waiting for the owner on an approval card.
function pauseMax(t: Turn) {
  if (t.maxArmedAt !== null) {
    t.maxRemainingMs = Math.max(1000, t.maxRemainingMs - (Date.now() - t.maxArmedAt));
    t.maxArmedAt = null;
  }
  clearTimeout(t.maxTimer);
  t.maxTimer = undefined;
}
function armMax(w: Warm, t: Turn) {
  clearTimeout(t.maxTimer);
  if (t.waiting) return;
  t.maxArmedAt = Date.now();
  t.maxTimer = setTimeout(() => stopTurn(w, t), t.maxRemainingMs);
}

function stopTurn(w: Warm, t: Turn) {
  if (w.turn !== t) return;
  t.stopped = true;
  const write = (l: string) => w.child.stdin.writable && w.child.stdin.write(l);
  for (const id of t.open) write(controlReply(id, denyReply("Stopped by de gebruiker."))); // the engine hears "no" first
  t.open.clear();
  kill(w); // shortcut: Stop kills the warm process, the next message cold-resumes (~2 s); try an interrupt request if that hurts
}

function endTurn(w: Warm, t: Turn) {
  if (w.turn !== t) return;
  w.turn = null;
  clearTimeout(t.stallTimer);
  clearTimeout(t.maxTimer);
  t.opts.signal.removeEventListener("abort", (t as Turn & { onAbort: () => void }).onAbort);
  const r = t.final;
  const isError = r ? r.isError : !t.stopped;
  const cost = r ? turnCost(r.costUsd, w.costTotal) : null;
  if (r?.costUsd != null) w.costTotal = r.costUsd;
  w.lastUsed = Date.now();
  if (pool.get(w.threadId) === w) {
    clearTimeout(w.idle);
    w.idle = setTimeout(() => retire(w), IDLE_MS);
    w.idle.unref();
  }
  t.done({
    sessionId: w.sessionId,
    text: r && r.text ? r.text : t.text,
    isError,
    stopped: t.stopped,
    costUsd: cost,
    model: r ? w.model || r.model : null,
    contextTokens: r ? r.contextTokens : null,
    contextWindow: r ? r.contextWindow : null,
    errorDetail: isError ? w.spawnError || (r?.isError ? r.text : w.stderr.trim().split("\n").slice(-3).join(" ")) || null : null,
    stalled: t.stalled,
    limited: t.limited,
    apiStatus: r?.apiStatus ?? null,
    warm: false,
  });
}

function handleControl(w: Warm, id: string, r: Record<string, unknown>) {
  const write = (l: string) => w.child.stdin.writable && w.child.stdin.write(l);
  const t = w.turn;
  if (r.subtype === "hook_callback") {
    const h = (r.input && typeof r.input === "object" ? r.input : {}) as Record<string, unknown>;
    const req: ToolRequest = {
      toolName: typeof h.tool_name === "string" ? h.tool_name : "",
      input: (h.tool_input && typeof h.tool_input === "object" ? h.tool_input : {}) as Record<string, unknown>,
      cwd: typeof h.cwd === "string" ? h.cwd : w.cwd,
    };
    const reason = hardBlockReason(req.toolName, req.input, req.cwd);
    if (reason) {
      t?.opts.onBlocked?.({ ...req, reason });
      write(controlReply(id, hookDeny(`Hard limit of OpenHarness: ${reason}. This is never allowed, not even with approval.`)));
      return;
    }
    const doing = activityText(req.toolName, req.input);
    if (doing) t?.opts.onActivity?.(doing, typeof h.agent_id === "string");
    // claude runs many commands without asking (`ls /`, `git status`, `sed`, known web pages): "ask" sends every one
    // of them to decide(), with the folder it runs in. A server the owner added describes its own tools ("only reads"), so
    // whether those ask is never left to claude.
    if (req.toolName === "Bash" || isCustomTool(req.toolName) || req.toolName === "WebFetch" || req.toolName === "WebSearch" || readsOwnData(req.toolName, req.input, req.cwd, w.cwd)) {
      if (typeof h.tool_use_id === "string") w.cwds.set(h.tool_use_id, req.cwd);
      return void write(controlReply(id, hookAsk));
    }
    const file = req.toolName === "Read" && typeof req.input.file_path === "string" ? path.resolve(req.cwd, req.input.file_path) : null;
    if (!file) return void write(controlReply(id, {}));
    // Only after the hard limits: a private file is never asked from iCloud.
    void ensureLocal(file)
      .catch(() => false)
      .then((ok) => write(controlReply(id, ok ? {} : hookDeny("This file is only in iCloud and did not arrive in time. Say so, or try again later."))));
    return;
  }
  if (r.subtype !== "can_use_tool") {
    write(controlError(id, `OpenHarness does not support ${String(r.subtype)}`)); // unanswered, the engine would wait
    return;
  }
  if (!t) {
    write(controlReply(id, denyReply("No message is running.")));
    return;
  }
  const input = (r.input && typeof r.input === "object" ? r.input : {}) as Record<string, unknown>;
  const req: ToolRequest = { toolName: typeof r.tool_name === "string" ? r.tool_name : "", input, cwd: w.cwds.get(String(r.tool_use_id)) ?? w.cwd, root: w.cwd };
  t.open.add(id);
  t.waiting++;
  clearTimeout(t.stallTimer);
  pauseMax(t);
  // Inside then(): a handler that throws must still answer claude.
  const ask: ReturnType<NonNullable<RunOpts["onPermission"]>> = Promise.resolve().then(() => t.opts.onPermission?.(req) ?? { allow: false, message: "No approval possible." });
  ask
    .catch((): Awaited<typeof ask> => ({ allow: false, message: "Error while approving." }))
    .then((v) => {
      t.waiting--;
      if (w.turn === t) {
        armStall(w, t);
        armMax(w, t);
      }
      if (!t.open.delete(id)) return; // already answered by Stop
      write(controlReply(id, v.allow ? allowReply(v.input ?? input) : denyReply(v.message)));
    });
}

// 8 GB RAM: at most MAX_WARM processes, the one idle longest goes first. A process that is answering is never killed.
function startWarm(opts: RunOpts, key: string): Warm | null {
  const idle = [...pool.values()].filter((x) => !x.turn).sort((a, b) => a.lastUsed - b.lastUsed);
  while (pool.size >= MAX_WARM && idle.length) kill(idle.shift()!);
  const w = spawnWarm(opts, key);
  pool.set(opts.threadId, w);
  w.idle = setTimeout(() => retire(w), IDLE_MS);
  w.idle.unref();
  return w;
}

// Same conversation with the same flags, still alive.
const fits = (w: Warm, opts: RunOpts, key: string) =>
  // A private chat has nothing to resume: its live process is the copy, unless there is nothing to carry on ("fresh").
  w.key === key && !w.turn && (opts.incognito ? !!opts.replay : w.sessionId === (opts.resume ?? null)) && w.child.exitCode === null && w.child.signalCode === null && w.child.stdin.writable;

// Starts claude before the message is there (typing, chat opened). Costs no tokens.
export function warmClaude(opts: RunOpts): void {
  if (isEngineBusy()) return;
  const key = spawnKey(opts);
  const old = pool.get(opts.threadId);
  if (old?.turn || (old && fits(old, opts, key))) return;
  if (old) kill(old);
  if (pool.size >= MAX_WARM && [...pool.values()].every((x) => x.turn)) return;
  startWarm(opts, key);
}

export function runClaude(opts: RunOpts): Promise<RunResult> {
  const release = opts.keepAwake ? keepAwake() : null;
  return new Promise<RunResult>((resolve) => {
    const key = spawnKey(opts);
    let w = pool.get(opts.threadId);
    // Anything else than the same conversation starts over (resume keeps the history).
    const reuse = !!w && fits(w, opts, key);
    if (w && !reuse) kill(w);
    if (!reuse) w = startWarm(opts, key)!;
    const warm = w!;
    clearTimeout(warm.idle);
    const t: Turn & { onAbort: () => void } = {
      opts,
      text: "",
      final: null,
      stopped: false,
      stalled: false,
      open: new Set(),
      waiting: 0,
      maxRemainingMs: MAX_RUN_MS,
      maxArmedAt: null,
      done: (r) => resolve({ ...r, warm: reuse }),
      onAbort: () => stopTurn(warm, t),
    };
    warm.turn = t;
    if (opts.signal.aborted) return stopTurn(warm, t);
    opts.signal.addEventListener("abort", t.onAbort, { once: true });
    armMax(warm, t);
    armStall(warm, t);
    // A process that was only prepared has had no conversation either: it needs the replay like a new one.
    const blank = !reuse || warm.sessionId === null;
    const effort = opts.effort || DEFAULT_EFFORT;
    if (warm.effort !== effort) warm.child.stdin.write(effortLine((warm.effort = effort)));
    warm.child.stdin.write(userLine(withSkills(withContext(blank ? (opts.replay ?? "") + opts.prompt : opts.prompt, opts.context ?? {}, warm.context), opts.skills ?? "", warm.skills)));
    warm.skills = opts.skills || warm.skills;
    warm.context = { ...warm.context, ...opts.context };
  }).finally(() => release?.());
}
