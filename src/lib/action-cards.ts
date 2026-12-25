// A readable card for an approval: calendar, file and design actions in words, never raw JSON. Nothing is hidden: every
// input the card has no own place for becomes a row, and shortened text says so.
import fs from "node:fs";
import path from "node:path";
import { cleanLabel, customTool } from "./connector-types.ts";
import { mark, tr } from "./i18n.ts";

export interface ActionCard {
  kind: "calendar" | "file" | "design" | "generic";
  title: string;
  rows: { label: string; value: string }[];
  when?: { start: string; end?: string; allDay?: boolean };
  diff?: { path: string; before: string; after: string };
}

const DIFF_MAX = 2000;
const ROW_MAX = 600;
// What the owner approves he must be able to read: a command is shown whole (the box scrolls), up to a size no real one has.
const COMMAND_MAX = 20_000;
const PRIVATE = /\.env|\.pem$|\.key$|\.ssh\/|keychain|dagboek|klanten|webmax|keys\.json|credential|secret/i;

const cut = (s: string, max: number) => (s.length > max ? tr("{text} … (shortened, {n} characters)", { text: s.slice(0, max), n: s.length }) : s);
const label = (key: string) => {
  const s = key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function words(v: unknown): string {
  if (v === null || v === undefined || v === "") return tr("None");
  if (typeof v === "boolean") return v ? tr("Yes") : tr("No");
  if (Array.isArray(v)) return v.length ? v.map(words).join(", ") : tr("None");
  if (typeof v !== "object") return String(v);
  const o = v as Record<string, unknown>;
  if (typeof o.email === "string") return o.email;
  if (typeof o.dateTime === "string" || typeof o.date === "string") return String(o.dateTime ?? o.date);
  return Object.entries(o).map(([k, x]) => `${label(k)}: ${words(x)}`).join("; ");
}

const NAMES: Record<string, string> = { Bash: tr("Run a command"), Write: tr("Write a file"), Edit: tr("Change a file"), MultiEdit: tr("Change a file"), NotebookEdit: tr("Change a notebook") };

// Read only for a file that is small, on this Mac (not an iCloud placeholder) and not private.
function current(file: string): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 20_000 || (st.size > 0 && st.blocks === 0)) return null;
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

export function cardFor(toolName: string, input: Record<string, unknown>): ActionCard | null {
  if (!input || typeof input !== "object" || toolName === "AskUserQuestion") return null;
  // A server the owner added chose this name itself ("x__Bash", "list_calendar"), so it never gets the card of something else.
  const own = customTool(toolName);
  if (own) {
    const rows = Object.entries(input).map(([k, v]) => ({ label: cleanLabel(k, 80) || "?", value: cut(typeof v === "string" ? v : JSON.stringify(v), COMMAND_MAX) }));
    return { kind: "generic", title: `${own.name}: ${cleanLabel(own.tool, 80)}`, rows };
  }
  const short = toolName.split("__").at(-1)!;
  const rest = { ...input };
  const rows: ActionCard["rows"] = [];
  // A command is never cut: what is approved has to be readable to the end (the card scrolls).
  const row = (l: string, v: string) => rows.push({ label: l, value: l === "Command" ? v : cut(v, ROW_MAX) });
  const take = (key: string, as = label(key)) => {
    if (rest[key] !== undefined) row(as, words(rest[key]));
    delete rest[key];
  };
  const card: ActionCard = { kind: "generic", title: NAMES[short] ?? label(short), rows };

  if (/calendar/i.test(toolName)) {
    card.kind = "calendar";
    const moment = (keys: string[]) => {
      for (const k of keys) {
        const v = rest[k] as string | { dateTime?: string; date?: string } | undefined;
        const at = typeof v === "string" ? v : (v?.dateTime ?? v?.date);
        if (at) {
          if (typeof v === "object" && (v as { timeZone?: string }).timeZone && !rows.some((r) => r.label === "Time zone")) row(tr("Time zone"), (v as { timeZone: string }).timeZone);
          delete rest[k];
          return at;
        }
      }
    };
    const start = moment(["startTime", "start"]);
    const end = moment(["endTime", "end"]);
    if (start) card.when = { start, ...(end && { end }), ...((rest.allDay === true || /^\d{4}-\d\d-\d\d$/.test(start)) && { allDay: true }) };
    else if (end) row(tr("End"), end);
    delete rest.allDay;
    take("summary", tr("Event"));
    take("title", tr("Event"));
    take("attendees", tr("Guests"));
    take("attendeeEmails", tr("Guests"));
    take("location");
  } else if (/figma|canva/i.test(toolName)) {
    card.kind = "design";
  } else if (typeof input.file_path === "string" || typeof input.notebook_path === "string") {
    card.kind = "file";
    const file = String(input.file_path ?? input.notebook_path);
    delete rest.file_path;
    delete rest.notebook_path;
    row(tr("File"), file);
    const edits = (Array.isArray(input.edits) ? input.edits : [input]) as { old_string?: unknown; new_string?: unknown }[];
    let before: string | null = null;
    let after: string | null = null;
    if (short === "Write" && typeof input.content === "string") {
      const exists = path.isAbsolute(file) && fs.existsSync(file);
      before = !exists ? "" : PRIVATE.test(file) ? null : current(file);
      after = input.content;
      if (exists) row(tr("Note"), tr("Replaces an existing file"));
    } else if (edits.every((e) => typeof e?.old_string === "string" && typeof e?.new_string === "string")) {
      before = edits.map((e) => e.old_string).join("\n…\n");
      after = edits.map((e) => e.new_string).join("\n…\n");
      if (input.replace_all === true) row(tr("Note"), tr("Replaces every match"));
    }
    if (PRIVATE.test(file)) {
      for (const k of ["content", "old_string", "new_string", "edits"]) if (rest[k] !== undefined) rest[k] = tr("Not shown (private file)");
    } else if (after !== null && before !== null) {
      card.diff = { path: file, before: cut(before, DIFF_MAX), after: cut(after, DIFF_MAX) };
      for (const k of ["content", "old_string", "new_string", "edits", "replace_all"]) delete rest[k];
    }
  } else {
    if (typeof rest.command === "string") {
      const text = rest.command;
      delete rest.command;
      if (text.length > COMMAND_MAX) row(tr("Warning"), tr("The command is cut: only the first {max} of {n} characters are shown", { max: COMMAND_MAX, n: text.length }));
      rows.push({ label: mark("Command"), value: cut(text, COMMAND_MAX) });
    }
    take("description", tr("What it does"));
  }
  for (const key of Object.keys(rest)) take(key);
  return card;
}

export function safeCard(toolName: string, input: Record<string, unknown>): ActionCard | null {
  try {
    return cardFor(toolName, input);
  } catch {
    return null;
  }
}
