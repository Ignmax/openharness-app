// Chat through Codex or OpenCode: chat only. Our guard and approval cards do not reach these programs, so they get no
// tools, no files of ours and no environment of ours. Proven against the real programs in tests/cli-guard.test.mjs.
// No "@/" imports, so node --test loads it.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { accountEnv, childEnv, CLI_NAMES, cliBin, codexStoreArgs, opencodeEnv, runCli } from "./cli-accounts.ts";
import type { FreeMessage } from "./free-llm.ts";
import type { ProviderFailure } from "./providers.ts";
import { tr } from "./i18n.ts";

export type ChatCli = "codex-cli" | "opencode-cli";
const TIMEOUT_MS = 2 * 60 * 1000;

// Every Codex feature that gives the model something to do.
const CODEX_OFF = "shell_tool unified_exec apps plugins multi_agent hooks browser_use browser_use_external in_app_browser computer_use image_generation code_mode_host external_agent_memory_import remote_plugin view_image goals tool_suggest".split(" ");

export class CliError extends Error {
  code: ProviderFailure["code"];
  constructor(message: string, code: ProviderFailure["code"]) {
    super(message);
    this.code = code;
  }
}

export interface CliCommand {
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
}

// `dir` is an empty folder of this one run. The message and history are never in here: they go over stdin.
export function buildCliRun(o: { cli: ChatCli; account: string; model: string; system: string; dir: string; session?: string; accountsRoot?: string }): CliCommand {
  const cwd = path.join(o.dir, "work");
  const config = path.join(o.dir, "config");
  for (const d of [cwd, config]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const login = accountEnv(o.cli, o.account, o.accountsRoot);
  if (o.cli === "codex-cli") {
    const file = path.join(o.dir, "system.md");
    fs.writeFileSync(file, o.system, { mode: 0o600 });
    const set = (kv: string) => ["-c", kv];
    const args = [
      "exec", "--json", "--ephemeral", "--skip-git-repo-check", "-C", cwd, "-m", o.model,
      "--ignore-user-config", "--ignore-rules", "--strict-config", "-s", "read-only", "--web-search", "disabled", "--no-subagents", "--no-read-memories",
      ...set('approval_policy="never"'), ...set("project_doc_max_bytes=0"), ...set(`model_instructions_file=${JSON.stringify(file)}`),
      ...set("include_permissions_instructions=false"), ...set("include_environment_context=false"), ...set("include_apps_instructions=false"),
      ...set("include_collaboration_mode_instructions=false"), ...set("skills.include_instructions=false"),
      ...codexStoreArgs(o.account),
      ...CODEX_OFF.flatMap((f) => ["--disable", f]),
      "-",
    ];
    return { args, env: childEnv(login), cwd };
  }
  const deny = { "*": "deny" };
  // OpenCode fills in {env:…} and {file:…} inside its config: a bot's own text must never do that.
  const prompt = o.system.replace(/\{(env|file):/gi, "($1:");
  const settings = { share: "disabled", autoupdate: false, instructions: [], permission: deny, agent: { openharness: { mode: "primary", prompt, permission: deny } } };
  const args = ["run", "--standalone", "--format", "json", "--archived", "--title", "openharness-chat", "-m", o.model, "--agent", "openharness", ...(o.session ? ["--session", o.session] : [])];
  return { args, env: childEnv({ ...opencodeEnv(config), OPENCODE_CONFIG_CONTENT: JSON.stringify(settings), ...login }), cwd };
}

export type CliEvent =
  | { kind: "text"; text: string }
  | { kind: "usage"; in: number; out: number }
  | { kind: "error"; message: string; status?: number; fatal: boolean; attempt?: number }
  | { kind: "tool" }
  | { kind: "ignore" };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

// Only what a plain answer is made of is let through. Anything else counts as doing something.
export function parseCliLine(cli: ChatCli, line: string): CliEvent {
  let d: Obj;
  try {
    d = obj(JSON.parse(line));
  } catch {
    return { kind: "ignore" };
  }
  const type = str(d.type);
  if (cli === "codex-cli") {
    if (type.startsWith("item.")) {
      const item = obj(d.item);
      if (item.type === "agent_message") return type === "item.completed" ? { kind: "text", text: str(item.text) } : { kind: "ignore" };
      if (item.type === "reasoning") return { kind: "ignore" };
      if (item.type === "error") return item.severity === "warning" ? { kind: "ignore" } : { kind: "error", message: str(item.message), fatal: false };
      return { kind: "tool" };
    }
    if (type === "turn.completed") {
      const u = obj(d.usage);
      return { kind: "usage", in: num(u.input_tokens), out: num(u.output_tokens) };
    }
    if (type === "turn.failed") return { kind: "error", message: str(obj(d.error).message), fatal: true };
    // A top level error can be a reconnect that goes well after all.
    if (type === "error") return { kind: "error", message: str(d.message), fatal: false };
    return { kind: "ignore" };
  }
  const part = obj(d.part);
  if (type === "text") return { kind: "text", text: str(part.text) };
  if (type === "step_start" || type === "reasoning") return { kind: "ignore" };
  if (type === "step_finish") {
    const t = obj(part.tokens);
    const cache = obj(t.cache);
    return { kind: "usage", in: num(t.input) + num(cache.read) + num(cache.write), out: num(t.output) + num(t.reasoning) };
  }
  // "retry": OpenCode asks the model again by itself.
  if (type === "error" || type === "retry") {
    const e = obj(d.error);
    return { kind: "error", message: `${str(e.type)} ${str(e.message) || str(obj(e.data).message)}`, status: num(e.status) || num(obj(e.data).statusCode) || undefined, fatal: type === "error", attempt: num(d.attempt) || undefined };
  }
  return type ? { kind: "tool" } : { kind: "ignore" };
}

// The program's own words never reach the chat: they can hold part of a key.
export function cliFailure(name: string, text: string, status?: number): CliError {
  const is = (re: RegExp) => re.test(text);
  if (is(/unexpected argument|unrecognized (flag|option|argument)|unknown (configuration field|feature flag|flag|option|argument)/i)) return new CliError(tr("This version of {name} is not supported.", { name }), "version");
  if (status === 402 || is(/insufficient[_ ]?(quota|balance|credits?|funds?)|out of credits?|no credits?|credit balance|payment required|billing/i)) return new CliError(tr("No credit left on this account."), "credit");
  if (is(/free-limit|usage[ _-]?limit|quota|limit reached|hit your .{0,20}limit/i)) return new CliError(tr("The usage limit of this account is reached."), "limit");
  if (status === 401 || status === 403 || is(/\b401\b|unauthori[sz]ed|not logged in|log in again|please log ?in|invalid[_ ]?(api[_ ]?key|authentication)|incorrect api key|authentication|token (has )?(expired|been revoked)|refresh token/i)) {
    return new CliError(tr("{name} is not logged in with this account.", { name }), "auth");
  }
  if (status === 429 || is(/\b429\b|too many requests|rate[ _-]?limit/i)) return new CliError(tr("Too many requests, try again later."), "rate");
  return new CliError(tr("{name} did not answer.", { name }), "unreachable");
}

// Each run has its own process group, so Stop also ends what the program started itself.
const g = globalThis as unknown as { __ohCliGroups?: Set<number>; __ohCliExit?: boolean };
const groups = (g.__ohCliGroups ??= new Set());
function killGroup(pid: number) {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // nothing left of it
  }
}
if (!g.__ohCliExit) {
  g.__ohCliExit = true;
  process.once("exit", () => groups.forEach(killGroup));
}

export interface CliChatResult {
  text: string;
  stopped: boolean;
  usage: { in: number; out: number } | null;
}

export async function runCliChat(o: {
  cli: ChatCli;
  account: string;
  model: string;
  messages: FreeMessage[]; // buildFreeMessages: the system prompt, the turns that may go along, the message
  signal: AbortSignal;
  onDelta: (text: string) => void;
  timeoutMs?: number;
  accountsRoot?: string;
  adjust?: (cmd: CliCommand) => void; // tests point the program at a fake model with this
}): Promise<CliChatResult> {
  const name = CLI_NAMES[o.cli];
  const bin = cliBin(o.cli);
  if (!bin) throw new CliError(tr("{name} is not installed.", { name }), "unreachable");
  if (o.signal.aborted) return { text: "", stopped: true, usage: null };
  const system = o.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const turns = o.messages.filter((m) => m.role !== "system");
  const history = turns.slice(0, -1).map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`).join("\n\n");
  const prompt = `${history ? `Earlier in this chat:\n${history}\n\n` : ""}New message:\n${turns.at(-1)?.content ?? ""}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-chat-"));
  const session = o.cli === "opencode-cli" ? `ses_${randomBytes(13).toString("hex")}` : undefined;
  let started = false;
  try {
    const cmd = buildCliRun({ cli: o.cli, account: o.account, model: o.model, system, dir, session, accountsRoot: o.accountsRoot });
    o.adjust?.(cmd);
    let text = "";
    let usage: CliChatResult["usage"] = null;
    let tool = false;
    let late = false;
    let fatal: { message: string; status?: number } | null = null;
    let soft: { message: string; status?: number } | null = null;
    let stderr = "";

    await new Promise<void>((resolve) => {
      const child = spawn(bin, cmd.args, { cwd: cmd.cwd, env: cmd.env, stdio: ["pipe", "pipe", "pipe"], detached: true });
      const pid = child.pid;
      if (pid) groups.add(pid);
      started = true;
      const kill = () => pid && killGroup(pid);
      const timer = setTimeout(() => ((late = true), kill()), o.timeoutMs ?? TIMEOUT_MS);
      let over = false;
      const end = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        o.signal.removeEventListener("abort", kill);
        kill(); // whatever it left running
        if (pid) groups.delete(pid);
        resolve();
      };
      o.signal.addEventListener("abort", kill, { once: true });
      child.on("error", (err) => ((stderr += err.message), pid === undefined && end()));
      child.stdin.on("error", () => {});
      child.stderr.on("data", (b: Buffer) => (stderr = (stderr + b.toString()).slice(-4000)));
      readline.createInterface({ input: child.stdout }).on("line", (line) => {
        if (tool) return;
        const ev = parseCliLine(o.cli, line);
        if (ev.kind === "tool") {
          tool = true;
          kill();
        } else if (ev.kind === "text" && ev.text) {
          const piece = text ? `\n\n${ev.text}` : ev.text;
          text += piece;
          o.onDelta(piece);
        } else if (ev.kind === "usage") usage = { in: (usage?.in ?? 0) + ev.in, out: (usage?.out ?? 0) + ev.out };
        else if (ev.kind === "error") {
          if (ev.fatal) fatal = ev;
          else soft = ev;
          if ((ev.attempt ?? 0) >= 3) kill(); // it keeps failing: no point in waiting out the backoff
        }
      });
      child.on("close", end);
      // A helper that keeps the pipes open would hold "close" back for ever.
      child.on("exit", () => setTimeout(end, 500).unref());
      child.stdin.end(prompt);
    });

    if (tool) throw new CliError(tr("{name} tried to run a tool, so the chat was stopped.", { name }), "unreachable");
    if (o.signal.aborted) return { text, stopped: true, usage };
    const why = (fatal ?? soft) as { message: string; status?: number } | null;
    if (late && !why) throw new CliError(tr("{name} did not answer in time.", { name }), "unreachable");
    // `usage` only comes with a turn that finished.
    if (!fatal && usage && text.trim()) return { text, stopped: false, usage };
    throw cliFailure(name, why?.message || stderr, why?.status);
  } finally {
    // OpenCode keeps every chat in its database; ours is taken out again.
    if (session && started) await runCli("opencode-cli", o.account, ["session", "delete", session, "--standalone"], { root: o.accountsRoot }).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
