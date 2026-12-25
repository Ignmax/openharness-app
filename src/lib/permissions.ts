// What a tool call does in each permission mode of a chat: run, ask the owner with a card, or refuse.
// The hard limits in guard.ts come first and no mode can lift them. No "@/" imports, so node --test can load it.
import fs from "node:fs";
import path from "node:path";
import { checkPath, expandHome, hardBlockReason, realish } from "./guard.ts";
import type { PermissionMode } from "./permission-modes.ts";
import { shellCommands } from "./shell-words.ts";
import { DATA_DIR } from "./state-core.ts";

type Rule = "allow" | "card" | "deny";
export type { PermissionMode };

const EDITS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const READS = new Set(["Read", "Glob", "Grep"]);
// Files that decide what runs later: an edit there always gets a card.
const RUNS_LATER = /(^|\/)(\.git|\.claude|\.husky|\.vscode)(\/|$)|(^|\/)(\.mcp\.json|package\.json)$/i;
// Whole commands that only show something. Anything else in Auto gets a card, also `cat` and `grep`: Read and Grep do that.
// (the owner' own claude hook rewrites `ls` to `rtk ls` and `cat` to `rtk read`, so that first word is skipped.)
const LOOK = /^(pwd|date|ls( -[alh1]+)?( [\w./-]+)?|git (status( -s| --short| -sb)?|diff --stat|log --oneline( -\d+)?|branch))$/;
// Full access: commands that cannot reach outside the folder, each with the short flags that keep it so. A script could
// ask the Keychain through `security`, which the sandbox does not stop (checked 23-12), so node, python, pnpm and the like
// keep their card. No flag that follows links (cp -R, grep -R, diff -r, ls -L), reads a list of files or takes a program:
// `grep -r` stays, it does not follow links (checked 23-12, also Claude's own grep).
const PLAIN: Record<string, RegExp> = {
  ls: /^-[1AaFGhlrSt]+$/, cat: /^-[benstuv]+$/, head: /^-([nc]?\d*|q|v)$/, tail: /^-([nc]?\d*|q|r|v)$/, wc: /^-[clmw]+$/,
  grep: /^-([EFGHIchilnoqrsvwxe]+|[ABCm]\d*)$/, diff: /^-([BNbiqwu]+|U\d*)$/, mkdir: /^-[pv]+$/, touch: /^-[acm]+$/,
  cp: /^-[finpv]+$/, mv: /^-[finv]+$/, echo: /^-[neE]+$/, pwd: /^-[LP]$/, date: /^-[ju]+$/, cd: /^$/, read: /^-[ln]$/,
};
const GIT = new Set(["status", "diff", "log", "show", "add", "branch"]);
const GIT_FLAG = /^(--|-(\d+|n\d*|[Aapsuv]+|sb|r|vv)|--(all|cached|staged|stat|shortstat|numstat|name-only|name-status|oneline|short|porcelain|graph|decorate|follow|patch|no-color|list))$/;
// A repository setting that starts a program or points outside the folder.
const GIT_REACH = /external|textconv|fsmonitor|worktree|hookspath|filter|include|pager|attributesfile/i;

// Where `raw` really ends up, relative to the project folder. Null when that is outside it, through a link that cannot be
// followed, or in the data of OpenHarness itself (all chats).
function within(raw: string, root: string, from = root): string | null {
  const abs = path.resolve(from, expandHome(raw));
  // A link that points nowhere yet is not resolved by realpath, and writing through it can land anywhere.
  for (let p = abs; p !== path.dirname(p); p = path.dirname(p)) {
    if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() && !fs.existsSync(p)) return null;
  }
  const top = realish(root);
  const real = realish(abs);
  const rel = path.relative(top, real);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const data = realish(DATA_DIR).toLowerCase() + path.sep;
  if ((real.toLowerCase() + path.sep).startsWith(data) && !(top.toLowerCase() + path.sep).startsWith(data)) return null;
  return rel || ".";
}

function insideFolder(input: Record<string, unknown>, root: string, cwd: string): string | null {
  if (typeof input.pattern === "string" && /^[/~]|(^|\/)\.\.(\/|$)/.test(input.pattern) && !("output_mode" in input)) return null;
  const raw = input.file_path ?? input.notebook_path ?? input.path;
  if (raw === undefined) return within(cwd, root);
  if (typeof raw !== "string" || checkPath(raw, cwd)) return null;
  return within(raw, root, cwd);
}

// git reads the whole repository: it must start inside the folder and have no setting that reaches out of it.
function ownRepo(dir: string, root: string): boolean {
  for (let d = dir; ; d = path.dirname(d)) {
    const git = path.join(d, ".git");
    const st = fs.lstatSync(git, { throwIfNoEntry: false });
    if (st) {
      if (!st.isDirectory() || within(d, root) === null || fs.existsSync(path.join(git, "objects/info/alternates"))) return false;
      try {
        return !GIT_REACH.test(fs.readFileSync(path.join(git, "config"), "utf8"));
      } catch {
        return true;
      }
    }
    if (d === path.dirname(d)) return true; // no repository at all: git has nothing to read
  }
}

// True only when every word is proven harmless; anything we do not know for sure gets a card.
function plainCommand(cmd: string, root: string, cwd: string): boolean {
  // Outside quotes nothing that expands, redirects, groups or is a wildcard (which can match a link). A quote that is
  // left over after taking out the quoted words can still do any of that.
  if (/['"`$<>(){}*?[\\\n]/.test(cmd.replace(/'[^']*'|"[^"$`\\]*"/g, "q"))) return false;
  const dirs = [cwd]; // `cd` may or may not have happened (a pipe, a `||`), so every folder so far counts
  let moved = false; // `mv` changes what a later word means, after it was checked
  return shellCommands(cmd, "~").every((all) => {
    const [name, ...args] = all[0] === "rtk" ? all.slice(1) : all;
    const git = name === "git";
    const flags = git ? (GIT.has(args[0]) ? GIT_FLAG : null) : Object.hasOwn(PLAIN, name) ? PLAIN[name] : null;
    if (moved || !flags || (git && !dirs.every((d) => ownRepo(d, root)))) return false;
    moved = name === "mv";
    const paths: string[] = [];
    // The first word of a grep is what it looks for, not a file, unless `-e` already gave that.
    let pattern = name === "grep" && !args.some((a) => /^-[A-Za-z]*e/.test(a));
    for (const word of git ? args.slice(1) : args) {
      if (word.startsWith("-") && word !== "-") {
        if (!flags.test(word)) return false;
        continue;
      }
      if (pattern) {
        pattern = false;
        continue;
      }
      for (const part of git ? word.split(":") : [word]) {
        // `~` and `=cmd` expand, and `link/..` is not where it looks to be.
        if (/^[~=]|(^|\/)\.\.(\/|$)/.test(part) || RUNS_LATER.test(part)) return false;
        if (part) paths.push(part);
      }
    }
    if (!paths.every((p) => dirs.every((d) => within(p, root, d) !== null))) return false;
    // A folder hides which file is opened: `diff a b/` reads b/a, `cp x b/` writes b/x, and either can be a link.
    const folder = (p: string, d: string) => fs.statSync(path.resolve(d, p), { throwIfNoEntry: false })?.isDirectory();
    if (name === "diff" && paths.some((p) => dirs.some((d) => folder(p, d)))) return false;
    if ((name === "cp" || name === "mv") && paths.length > 1) {
      const to = paths.at(-1)!;
      if (dirs.some((d) => folder(to, d) && paths.slice(0, -1).some((p) => within(path.join(to, path.basename(p)), root, d) === null))) return false;
    }
    if (name === "cd") {
      if (paths.length !== 1 || paths[0] === "-") return false;
      dirs.push(path.resolve(dirs.at(-1)!, paths[0]));
    }
    // `grep -r .` over a folder that holds the data of OpenHarness reads that too.
    const deep = name === "grep" && args.some((w) => /^-[A-Za-z]*r/.test(w));
    return !deep || !(paths.length ? paths : ["."]).some((p) => dirs.some((d) => holdsData(path.resolve(d, p), root)));
  });
}

/** Claude reads inside its folder without asking; OpenHarness' own data (all chats) must still get a card there. */
export function readsOwnData(toolName: string, input: Record<string, unknown>, cwd: string, root: string): boolean {
  if (toolName !== "Read" && toolName !== "Grep") return false; // Glob only gives names
  const target = path.resolve(cwd, expandHome(String(input.file_path ?? input.path ?? ".")));
  const lower = (p: string) => realish(p).toLowerCase() + path.sep;
  const data = lower(DATA_DIR);
  return !lower(root).startsWith(data) && (lower(target).startsWith(data) || (toolName === "Grep" && holdsData(target, root)));
}

// The data folder sits below `dir` and is not the project itself.
function holdsData(dir: string, root: string): boolean {
  const lower = (p: string) => realish(p).toLowerCase() + path.sep;
  const data = lower(DATA_DIR);
  return data.startsWith(lower(dir)) && !lower(root).startsWith(data) && fs.existsSync(DATA_DIR);
}

// Bypass, outside the folder of the chat: dot files and Library hold keys and what runs later.
const HIDDEN = /(^|\/)(\.(?!\.?(\/|$))|Library(\/|$))/i;
const READER = /^(ls|cat|head|tail|wc|grep|diff|pwd|date|cd|echo)$/;
// Built-in connectors: reading and making something of your own. Anything that reaches someone else or removes is not here.
const HARMLESS = /^mcp__claude_ai_\w+?__(get|list|search|read|find|suggest|query|fetch|view|download|create[-_](event|file|draft|design|folder|label))([-_]|$)/;
const REACHES = /send|share|invite|reply|publish|delete|trash|remove|clear|pay|order|buy|checkout|post|respond/i;
const OTHERS = /attendee|recipient|guest|share|invite|permission|^(to|cc|bcc)$/i;

// What still asks in Bypass: money, deleting, sending, and whatever cannot be read through (scripts, unknown tools).
function bypassRuns(o: { toolName: string; input: Record<string, unknown>; cwd: string }, root: string): boolean {
  const { toolName, input, cwd } = o;
  // A folder that holds OpenHarness, or lies in it, gets no shortcut: the code of the app is not changed unasked.
  const app = within(process.cwd(), root) !== null || within(root, process.cwd()) !== null;
  if (EDITS.has(toolName)) {
    const own = app ? null : insideFolder(input, root, cwd);
    if (own) return !RUNS_LATER.test(own);
    const file = insideFolder(input, "/", cwd);
    // Never the code of OpenHarness itself from a chat: it holds the guard.
    return !!file && !RUNS_LATER.test(file) && !HIDDEN.test(file) && within(String(input.file_path ?? input.notebook_path), process.cwd(), cwd) === null;
  }
  if (READS.has(toolName)) {
    if (readsOwnData(toolName, input, cwd, root)) return false;
    if (insideFolder(input, root, cwd)) return true;
    const file = insideFolder(input, "/", cwd);
    return toolName !== "Grep" && !!file && !HIDDEN.test(file); // Grep reads every file below, also private ones
  }
  if (toolName === "Bash") {
    const cmd = typeof input.command === "string" ? input.command.trim().replace(/^rtk /, "") : "";
    if (!app && plainCommand(cmd, root, cwd)) return true;
    const reads = shellCommands(cmd, "~").every((all) => {
      const [name, ...args] = all[0] === "rtk" ? all.slice(1) : all;
      return READER.test(name) && !args.some((a) => HIDDEN.test(a) || (name === "grep" && /^-[A-Za-z]*r/.test(a)));
    });
    return reads && plainCommand(cmd, "/", cwd);
  }
  if (toolName === "WebSearch" || toolName === "WebFetch" || toolName.startsWith("mcp__context7__")) return true;
  const action = toolName.split("__").slice(2).join("__");
  return HARMLESS.test(toolName) && !REACHES.test(action) && !(action.startsWith("create") && Object.keys(input).some((k) => OTHERS.test(k)));
}

export function decide(o: { mode: PermissionMode; toolName: string; input: Record<string, unknown>; cwd: string; root?: string; rule: Rule }): Rule {
  const root = o.root ?? o.cwd;
  if (hardBlockReason(o.toolName, o.input, o.cwd)) return "card"; // approvals.ask shows it as blocked, with the reason
  if (o.rule !== "card") return o.rule;
  if (o.mode === "supervised") return "card";
  if (o.mode === "bypass") return bypassRuns(o, root) ? "allow" : "card";
  if (EDITS.has(o.toolName)) {
    const file = insideFolder(o.input, root, o.cwd);
    return file && !RUNS_LATER.test(file) ? "allow" : "card";
  }
  if (o.mode === "acceptEdits") return "card";
  if (READS.has(o.toolName)) return !readsOwnData(o.toolName, o.input, o.cwd, root) && insideFolder(o.input, root, o.cwd) ? "allow" : "card";
  if (o.toolName === "Bash") {
    const cmd = typeof o.input.command === "string" ? o.input.command.trim().replace(/^rtk /, "") : "";
    return (o.mode === "fullAccess" || LOOK.test(cmd)) && plainCommand(cmd, root, o.cwd) ? "allow" : "card";
  }
  if (o.mode !== "fullAccess") return "card";
  // No WebFetch: any address can carry what was read to whoever wrote the page or file that asked for it.
  if (o.toolName === "WebSearch") return "allow";
  if (o.toolName.startsWith("mcp__context7__")) return "allow";
  // Of all changes in other apps only a new event of your own is harmless: guests would get an email.
  return o.toolName === "mcp__claude_ai_Google_Calendar__create_event" && !Object.keys(o.input).some((k) => /attendee|recipient|guest/i.test(k)) ? "allow" : "card";
}
