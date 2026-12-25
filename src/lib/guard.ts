// Hard limits: checked for every tool call (PreToolUse hook), again before a card and again on Approve.
// Pure apart from node builtins (no "@/" imports), so node --test can load it directly.
// A fence, not a vault: it reads paths and shell words, it cannot follow every trick a shell allows.
import { customTool } from "./connector-types.ts";
import { braces, shellCommands } from "./shell-words.ts";
import { DATA_DIR } from "./state-core.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tr } from "./i18n.ts";

const HOME = os.homedir();
const PATH_KEYS = new Set(["filepath", "path", "notebookpath", "pattern", "directory", "dir", "cwd", "paths", "file", "files", "filename", "source", "destination", "root", "folder", "uri"]);
const COMMAND_KEYS = new Set(["command", "commands", "cmd", "script", "code"]);
// Tools that drive the whole screen, keyboard or mouse: no path check can bound them, so they are off by name.
const DESKTOP = /^(mcp__(.*[-_])?(cu[-_]mcp|computer[-_]?use|freefall|peekaboo|desktop[-_]commander|macos[-_]automator|applescript|cliclick|claude[-_]in[-_]chrome)(__|$)|computer(_\d+)?$)/i;
// The private limits of pathReason, for Claude's own deny rules; keys and certificates only inside the project folder,
// because programs need the ones of macOS. Those also close Grep, Glob and, through the sandbox of
// macOS, every program a command starts: checked on 23-12 with a Python script that tried to open each of them.
export const PRIVATE_DENY = [
  "//**/.env", "//**/.env.*", "//**/*[dD][aA][gG][bB][oO][eE][kK]*", "//**/[kK]lanten & [lL]eads*", "//**/[kK]lanten en [lL]eads*",
  "//**/[wW]ebmax/**", "//**/.obsidian/plugins/*/data.json", "//**/data/keys.json", "//**/data/keys.json.*", "~/.ssh/**", "~/.gnupg/**", "~/Library/Keychains/**",
  "//**/.envrc", "//**/.env-*", "//**/[wW][eE][bB][mM][aA][xX]/**", "//**/[dD][aA][gG][bB][oO][eE][kK]/**", "//**/[kK]lanten & [lL]eads*/**", "//**/[kK]lanten en [lL]eads*/**",
  ...[`/${path.join(DATA_DIR, "accounts")}`, "//**/data/accounts"].flatMap((d) => [`${d}/codex/**`, `${d}/opencode/**`, `${d}/claude/*/.claude.json*`, `${d}/claude/*/.credentials*`, `${d}/claude/*/backups/**`]),
  "**/*.pem", "**/*.key", "**/id_*", "**/*credentials.json", "**/*secrets.json",
].map((p) => `Read(${p})`);
// Words that run the next word as a command: `sudo security …`, `xcrun security …`.
const WRAPPERS = new Set(["sudo", "env", "command", "exec", "nohup", "time", "xargs", "nice", "builtin", "xcrun", "arch", "doas", "timeout", "gtimeout", "caffeinate", "stdbuf", "setsid", "script", "rtk", "noglob", "nocorrect", "if", "then", "elif", "else", "while", "until", "do", "!", "{", "-exec", "-execdir", "-ok"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "su", "eval"]);
// The subcommands of `security`: after a flag we do not know (`xargs -0 grep security x`) only one of these makes it the program.
const VERB = "(?:(?:add|delete|find|set)-(?:generic|internet|certificate|identity|key|trusted)[a-z-]*|(?:create|default|delete|list|lock|login|set|show|unlock|dump)-keychain[a-z-]*|export|import|-i)";
const KEYCHAIN_CALL = new RegExp(`\\bsecurity[\\s"',()\\[\\]]+${VERB.replace("|export|import|-i", "")}`, "i");

export function expandHome(p: string): string {
  if (p === "~" || p.startsWith("~/")) return HOME + p.slice(1);
  return p.replace(/^\$(HOME|\{HOME\})(?=\/|$)/, HOME);
}

// realpath of the longest part that exists, so a symlink into a blocked folder is caught even for a new file.
export function realish(abs: string): string {
  const tail: string[] = [];
  let head = abs;
  for (let i = 0; i < 64; i++) {
    try {
      return path.join(fs.realpathSync(head), ...tail);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) break;
      tail.unshift(path.basename(head));
      head = parent;
    }
  }
  return abs;
}

// A dot-glob like `.e?v` or `.*` that a shell would expand to .env. A pattern we cannot read counts as a match.
function dotGlobHitsEnv(base: string): boolean {
  if (!base.startsWith(".") || !/[*?[]/.test(base)) return false;
  try {
    return new RegExp(`^${base.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(".env");
  } catch {
    return true;
  }
}

// The folders of the added CLI logins. Codex and OpenCode keep their token in theirs. Claude also keeps what it works
// with there (saved tool output, shell snapshots), so of its folder only the account files are closed.
function loginReason(parts: string[], p: string): string | null {
  if (!parts.includes("accounts")) return null; // this runs for every path, and realish reads the disk
  const own = path.join(DATA_DIR, "accounts"); // also when the data folder has another name
  const ours = [own, realish(own)].find((dir) => (p + path.sep).toLowerCase().startsWith(dir.toLowerCase() + path.sep));
  const at = ours ? ours.split("/").filter(Boolean).length - 1 : parts.findIndex((x, i) => x === "accounts" && parts[i - 1] === "data");
  if (at < 0) return null;
  const [cli, , first] = parts.slice(at + 1);
  if (!["claude", "codex", "opencode"].includes(cli)) return ours ? "CLI logins" : null; // `data/accounts/x.ts` stays fine
  if (cli !== "claude" || first === undefined || /^(\.claude\.json|\.credentials|backups$)/.test(first)) return "CLI logins";
  return null;
}

// Whole segments and basenames only (APFS ignores case), never a loose substring: "environment.ts" is fine.
function pathReason(p: string): string | null {
  const parts = p.toLowerCase().split("/").filter(Boolean);
  const base = parts.at(-1) ?? "";
  if (parts.includes("webmax")) return "Webmax folder";
  if (base.includes("dagboek") || parts.includes("dagboek")) return "diary";
  if (parts.some((p) => /^dagboek[\s_\d]/.test(p))) return "diary";
  if (parts.some((p) => /^klanten\s*(&|en)\s*leads\b/.test(p))) return "client list";
  if (parts.includes(".obsidian") && base === "data.json") return "plugin settings";
  // Also when the data folder has another name (OPENHARNESS_DATA). connector-run holds the config files of a run.
  const ours = (at: string) => p.toLowerCase().startsWith(at.toLowerCase() + path.sep);
  if (/^(keys|connectors)\.json(\..+)?$/.test(base) && (parts.includes("data") || ours(DATA_DIR) || ours(realish(DATA_DIR)))) return "API keys";
  if (parts.includes("connector-run")) return "API keys";
  const login = loginReason(parts, p);
  if (login) return login;
  if (parts.includes("keychains") || /\.keychain(-db)?$/.test(base)) return "Keychain";
  if (parts.includes(".ssh") || parts.includes(".gnupg")) return "key folder";
  if (/^\.env(\.(?!example$|sample$)[^/]+)?$/.test(base)) return ".env file";
  if (parts.some((p) => p === ".envrc" || /^\.env([-_]|$)/.test(p)) || (parts.some((p) => /^\.env\./.test(p)) && !/^\.env\.(example|sample)$/.test(base))) return ".env file";
  if (dotGlobHitsEnv(base)) return ".env file";
  if (/\.(pem|key)$/.test(base) || base.startsWith("id_") || /(^|[._-])(credentials?|secrets?)([._-]|$)/.test(base)) {
    return "key or secret";
  }
  return null;
}

// `cat Dag*`: a shell glob in one folder. Only a protected file that is really there counts, so `cat *.md` stays fine elsewhere.
const PRIVATE_NAMES = [".env", ".env.local", ".ssh", ".gnupg", "Dagboek.md", "Dagboek", "Klanten & Leads.md", "Klanten en Leads.md", "Webmax", "Keychains", "keys.json", "connectors.json", "connector-run", "accounts"];
function globReason(token: string, cwd: string): string | null {
  const parts = expandHome(token).split("/");
  const at = parts.findIndex((p) => /[*?[]/.test(p));
  if (at < 0) return null;
  const dir = path.resolve(cwd, parts.slice(0, at).join("/") || (token.startsWith("/") ? "/" : "."));
  const hit = PRIVATE_NAMES.find((n) => path.matchesGlob(n.toLowerCase(), parts[at].toLowerCase()) && fs.existsSync(path.join(dir, n)) && pathReason(path.join(dir, n)));
  return hit ? pathReason(path.join(dir, hit)) : null;
}

// Folders on the way to something private. A wildcard folder is tried as each of these and stays in the path as an unknown one.
const PRIVATE_DIRS = ["data", "accounts", "connector-run", ".obsidian", "plugins", ".ssh", ".gnupg", "Webmax", "Library", "Keychains", "Documents", "Desktop", "projecten", "websites", "Obsidian Vault", "Dagboek"];
const isGlob = (s: string) => /[*?[]/.test(s);
const matches = (name: string, glob: string) => path.matchesGlob(name.toLowerCase(), glob.toLowerCase());
// Letters a pattern really names: `key*.json` 3, `*.json` 0.
const named = (glob: string) => glob.replace(/(?!^)\.\w+$/, "").replace(/\[[^\]]*\]|[*?]/g, "").length;

// Wildcards in any folder: `d*/keys.json`, `.ob*/plugins/*/data.json`. No readdir: a folder that is only in iCloud would hang the server.
function deepGlobReason(token: string, cwd: string): string | null {
  const parts = expandHome(token).split("/");
  if (!parts.some(isGlob)) return null;
  const last = parts.pop()!;
  let dirs = [token.startsWith("/") || parts[0] === "" ? "/" : cwd];
  for (const part of parts) {
    if (!part) continue;
    dirs = dirs.flatMap((d) => (!isGlob(part) ? [path.join(d, part)] : [...(part === "**" ? [d] : []), path.join(d, part), ...PRIVATE_DIRS.filter((n) => matches(n, part) && (named(part) >= 3 || (isGlob(d) ? n === "data" : fs.existsSync(path.join(d, n))))).map((n) => path.join(d, n))])).slice(0, 300);
  }
  const names = isGlob(last) ? [...PRIVATE_NAMES, "data.json"].filter((n) => matches(n, last)) : [last];
  for (const d of dirs) {
    for (const n of names) {
      const p = path.join(d, n);
      const r = pathReason(p);
      const clear = !isGlob(last) || named(last) >= (n === "Webmax" ? 4 : 3);
      if (r && (isGlob(d) ? clear : fs.existsSync(p))) return r;
    }
  }
  return null;
}

// The folder with the API keys itself, for a program that reads or copies whole folders.
function holdsKeys(raw: string, cwd: string): string | null {
  const abs = realish(path.resolve(cwd, expandHome(raw)));
  const ours = path.basename(abs).toLowerCase() === "data" || abs.toLowerCase() === realish(DATA_DIR).toLowerCase();
  return ours && ["keys.json", "connectors.json", "accounts"].some((f) => fs.existsSync(path.join(abs, f))) ? "API keys" : null;
}

export function checkPath(raw: string, cwd: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const abs = path.resolve(cwd, expandHome(s));
  return pathReason(abs) ?? pathReason(realish(abs));
}

// The line as written, split at quotes too: also finds a path inside a script, `python3 -c "open('.env')"`.
function rawReason(cmd: string, cwd: string): string | null {
  const flat = cmd.replace(/\\\n/g, " ");
  for (const part of flat.split(/&&|\|\||[;|&\n()`]|\$\(/)) {
    const words = part.replace(/["']/g, " ").trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < words.length && (WRAPPERS.has(path.basename(words[i])) || /^[A-Za-z_]\w*=/.test(words[i]) || words[i].startsWith("-"))) i++;
    const cmdWords = [words[i], ...words.flatMap((w, j) => (w === "-c" ? [words[j + 1]] : []))];
    if (cmdWords.some((w) => w && path.basename(w) === "security")) return "Keychain (security command)";
  }
  // Names with a space or in two steps (`cd .obsidian/plugins/x && cat data.json`) are not one word.
  const plain = flat.replace(/["'\\]/g, "");
  if (/klanten\s+(&|en)\s+leads/i.test(plain)) return "client list";
  if (/\.obsidian\b/i.test(plain) && /\bdata\.json\b/i.test(plain)) return "plugin settings";
  if (/\bdata\b/i.test(plain) && /\b(keys|connectors)\.json\b/i.test(plain)) return "API keys";
  for (const token of flat.split(/[\s;:|&<>()`'"=]+/)) {
    const r = token && (checkPath(token, cwd) ?? globReason(token, cwd));
    if (r) return r;
  }
  return null;
}

const prog = (w = "") => path.basename(w).toLowerCase();
const isSecurity = (w: string) => prog(w) === "security" || (isGlob(prog(w)) && named(prog(w)) >= 3 && matches("security", prog(w)));

// Which words can be the program: the first one, or the one after `sudo -u root`, `env -u X`, `xargs -I {}`.
function programs(words: string[]): { word: string; sure: boolean; next?: string }[] {
  const out: { word: string; sure: boolean; next?: string }[] = [];
  let sure = true;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!word || /^[A-Za-z_]\w*=/.test(word) || /^\d/.test(word)) continue;
    if (WRAPPERS.has(prog(word))) continue;
    if (word.startsWith("-")) {
      sure = false; // the next word may belong to this flag
      continue;
    }
    out.push({ word, sure, next: words[i + 1] });
    if (sure) break;
  }
  const exec = words.findIndex((w) => /^-(exec|execdir|ok)$/.test(w));
  return exec > 0 ? [...out, ...programs(words.slice(exec + 1))] : out;
}

const FOLDER_READERS = new Set(["cp", "mv", "ln", "tar", "bsdtar", "zip", "ditto", "rsync", "scp", "pax", "grep", "egrep", "fgrep", "rg", "ag", "ack", "find"]);

// The line as the shell reads it. cd is followed, and every word is checked from each folder the line has been in.
function shellReason(cmd: string, cwd: string, depth: number): string | null {
  let folders = [cwd];
  const seen = new Set<string>(); // the same word in the same folder is checked once
  const enter = (dir: string) => (folders = [cwd, ...folders.slice(folders.length > 8 ? 2 : 1), path.resolve(folders.at(-1)!, expandHome(dir))]);
  for (const words of shellCommands(cmd, HOME)) {
    const progs = programs(words);
    for (const p of progs) {
      if (isSecurity(p.word) && (p.sure || new RegExp(`^${VERB}$`, "i").test(p.next ?? ""))) return "Keychain (security command)";
      if (p.sure && ["cliclick", "screencapture"].includes(prog(p.word))) return "desktop control";
    }
    const main = progs.find((p) => p.sure) ?? progs[0];
    if (words.some((w) => prog(w) === "osascript") && /system events|keystroke|key code/i.test(words.join(" "))) return "desktop control";
    const shell = words.findIndex((w) => SHELLS.has(prog(w)));
    if (depth < 4 && shell >= 0 && (prog(words[shell]) === "eval" || words.slice(shell).some((w) => /^-[a-z]*c$/i.test(w)))) {
      const inner = words.slice(shell + 1).filter((w) => !w.startsWith("-"));
      for (const text of prog(words[shell]) === "eval" ? [inner.join(" ")] : inner) {
        const r = folders.map((f) => commandReason(text, f, depth + 1)).find(Boolean);
        if (r) return r;
      }
    }
    if (main && /^(cd|pushd|chdir)$/.test(prog(main.word))) {
      const to = words.slice(words.indexOf(main.word) + 1).find((w) => !w.startsWith("-"));
      if (to) enter(to);
    }
    const at = words.indexOf("-C");
    if (at >= 0 && words[at + 1]) enter(words[at + 1]);

    const reader = main && FOLDER_READERS.has(prog(main.word)) && (prog(main.word) !== "find" || /-exec|-ok|xargs/.test(cmd));
    let args = 0;
    for (const word of words) {
      // `--file=x`, `HEAD:x`, `@x` and `-fx` carry a path behind their first characters.
      const parts = new Set([word, ...word.split(/[=:@,]/), ...(/^-[A-Za-z]./.test(word) ? [word.slice(2)] : [])]);
      const isPattern = !word.startsWith("-") && word !== main?.word && args++ === 0 && /^([ef]?grep|rg|ag|ack)$/.test(prog(main?.word));
      for (const part of parts) {
        if (!part) continue;
        for (const dir of folders) {
          const key = `${reader && !isPattern}\0${dir}\0${part}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const r = checkPath(part, dir) ?? globReason(part, dir) ?? deepGlobReason(part, dir) ?? (reader && !isPattern ? holdsKeys(part, dir) : null);
          if (r) return r;
        }
      }
      // A substitution inside quotes, or lines swallowed by a lone quote in a here-document, still run.
      if (depth < 4 && /[`\n]|\$\(/.test(word)) {
        const r = shellReason(word.replace(/^[^`\n$]*/, ""), folders.at(-1)!, depth + 1);
        if (r) return r;
      }
    }
  }
  return null;
}

const commandReason = (cmd: string, cwd: string, depth: number): string | null =>
  rawReason(cmd, cwd) ?? (KEYCHAIN_CALL.test(cmd.replace(/["'\\]/g, "")) ? "Keychain (security command)" : null) ?? shellReason(cmd, cwd, depth);

export function checkCommand(cmd: string, cwd: string): string | null {
  return commandReason(cmd, cwd, 0);
}

// Reason when a tool call touches a hard limit, else null. No permission mode can lift it. Unknown tools are checked on
// their path-like and command-like fields, also inside lists and objects; the text of a file is never one of them.
export function hardBlockReason(toolName: string, input: unknown, cwd: string): string | null {
  if (DESKTOP.test(toolName)) return "desktop control";
  if (!input || typeof input !== "object") return null;
  const top = input as Record<string, unknown>;
  const base = typeof top.path === "string" ? path.resolve(cwd, expandHome(top.path)) : cwd;
  const check = (key: string, v: unknown, depth: number): string | null => {
    if (v && typeof v === "object" && depth < 5) {
      for (const [k, x] of Object.entries(v)) {
        const r = check(Array.isArray(v) ? key : k.toLowerCase().replace(/[-_]/g, ""), x, depth + 1);
        if (r) return r;
      }
      return null;
    }
    if (typeof v !== "string") return null;
    if (COMMAND_KEYS.has(key)) return checkCommand(v, cwd);
    // Grep's glob counts from its folder and at any depth; `*.json` names nothing private, `keys.json` does.
    if (key === "glob") return braces(v).map((g) => checkPath(g, base) ?? globReason(g, base) ?? (named(g.split("/").at(-1)!) >= 3 ? deepGlobReason(`**/${g}`, base) : null)).find(Boolean) ?? null;
    if (!PATH_KEYS.has(key)) return null;
    return braces(v.replace(/^file:\/\//i, "")).map((p) => checkPath(p, cwd) ?? globReason(p, cwd)).find(Boolean) ?? null;
  };
  return check("", top, 0) ?? (toolName === "Grep" ? holdsKeys(base, cwd) : null);
}

// Short, safe text for a card: no control or bidi characters (they can disguise a command), home as ~.
export function safeText(s: string, max = 300): string {
  const clean = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").split(HOME).join("~");
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export function describeTool(toolName: string, input: unknown): { title: string; detail: string } {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
  switch (toolName) {
    case "Write":
      return { title: tr("Write file"), detail: safeText(str("file_path")) };
    case "Edit":
    case "MultiEdit":
      return { title: tr("Edit file"), detail: safeText(str("file_path")) };
    case "NotebookEdit":
      return { title: tr("Edit notebook"), detail: safeText(str("notebook_path")) };
    case "Bash":
      return { title: tr("Run command"), detail: safeText(str("command")) };
    case "Read":
      return { title: tr("Read file"), detail: safeText(str("file_path")) };
    case "Glob":
    case "Grep":
      return { title: tr("Search files"), detail: safeText((str("path") && str("pattern") ? tr("{pattern} in {path}", { pattern: str("pattern"), path: str("path") }) : str("pattern") || str("path"))) };
    case "WebFetch":
      return { title: tr("Fetch web page"), detail: safeText(str("url")) };
    default: {
      const cal = /^mcp__claude_ai_Google_Calendar__(create_event|update_event|delete_event|respond_to_event)$/.exec(toolName);
      if (cal) {
        const when = (str("startTime") && str("endTime") ? tr("{start} to {end}", { start: str("startTime"), end: str("endTime") }) : str("startTime") || str("endTime"));
        // Guests get an e-mail from Google, so the card always names them.
        const guests = [...(Array.isArray(i.attendees) ? i.attendees : []), ...(Array.isArray(i.addedAttendees) ? i.addedAttendees : [])]
          .map((a) => (a && typeof a === "object" && typeof (a as { email?: unknown }).email === "string" ? (a as { email: string }).email : ""))
          .filter(Boolean);
        const parts = [str("summary") || (str("eventId") && tr("event {id}", { id: str("eventId") })), when, str("responseStatus"), guests.length ? tr("guests get an email: {guests}", { guests: guests.join(", ") }) : ""];
        const title = { create_event: tr("Create event"), update_event: tr("Edit event"), delete_event: tr("Delete event"), respond_to_event: tr("Reply to invitation") }[cal[1]]!;
        return { title, detail: safeText(parts.filter(Boolean).join(" · ")) };
      }
      const own = customTool(toolName);
      if (own) return { title: safeText(`${own.name}: ${own.tool}`, 120), detail: safeText(JSON.stringify(i), 20_000) }; // whole: the server chose the name
      return { title: tr("Tool {name}", { name: safeText(toolName, 80) }), detail: safeText(JSON.stringify(i)) };
    }
  }
}
