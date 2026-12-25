// Small pure helpers of the screens, kept here so they can be tested.

// Saves the newest value at most once per `ms`, and at once on flush. A value equal to the saved one is skipped.
import { locale, tr } from "./i18n.ts";
export function saveLater<T>(save: (v: T) => void, first: T, ms = 300) {
  let saved = JSON.stringify(first);
  let next: { v: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const n = next;
    next = null;
    if (!n || JSON.stringify(n.v) === saved) return;
    saved = JSON.stringify(n.v);
    save(n.v);
  };
  return {
    put(v: T) {
      next = { v };
      timer ??= setTimeout(flush, ms);
    },
    flush,
  };
}

// Cut Markdown into blocks at blank lines, never inside a code fence, a list or a table.
// A finished block stays the same string while the answer grows, so it is parsed once.
export function splitBlocks(text: string): string[] {
  const out: string[] = [];
  let block: string[] = [];
  let fence = "";
  let blank = false;
  for (const line of text.split("\n")) {
    if (!fence && blank && line.trim() && !/^(\s+\S|\s*([-*+]|\d+[.)])\s|\s*\|)/.test(line)) {
      out.push(block.join("\n"));
      block = [];
    }
    const f = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (f) fence = !fence ? f : f.startsWith(fence) ? "" : fence;
    blank = !line.trim();
    block.push(line);
  }
  out.push(block.join("\n"));
  return out;
}

export const greeting = (hour: number) => (hour >= 5 && hour < 12 ? tr("Good morning") : hour >= 12 && hour < 18 ? tr("Good afternoon") : tr("Good evening"));

// A tool the app does not know comes as JSON: show it as "name: value" lines. Every field stays, and cut-off JSON is shown as it is.
export function readable(detail: string): string {
  if (!detail.startsWith("{")) return detail;
  try {
    const rows = Object.entries(JSON.parse(detail) as Record<string, unknown>);
    const show = (v: unknown): string => (Array.isArray(v) ? v.map(show).join(", ") : v && typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k}: ${show(x)}`).join(", ") : String(v));
    return rows.map(([k, v]) => `${k}: ${show(v)}`).join("\n");
  } catch {
    return detail;
  }
}

// Marks <html> as hidden or quiet, so screens.css can pause the animations.
export function watchIdle(ms = 60_000) {
  const root = document.documentElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let armed = 0;
  const wake = () => {
    if (Date.now() - armed < 1000) return; // pointer events come in streams
    armed = Date.now();
    root.classList.remove("oh-idle");
    clearTimeout(timer);
    timer = setTimeout(() => root.classList.add("oh-idle"), ms);
  };
  const seen = () => root.classList.toggle("oh-hidden", document.hidden);
  seen();
  wake();
  document.addEventListener("visibilitychange", seen);
  addEventListener("pointermove", wake, { passive: true });
  addEventListener("keydown", wake);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", seen);
    removeEventListener("pointermove", wake);
    removeEventListener("keydown", wake);
  };
}

// The time of a calendar proposal. An all-day date stays that date in every time zone; anything unreadable is shown as it came.
export function whenText(w: { start: string; end?: string; allDay?: boolean }): string {
  const show = (s: string) => {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return s;
    const day = { weekday: "short", day: "numeric", month: "long", year: "numeric" } as const;
    return d.toLocaleString(locale(), w.allDay || /^\d{4}-\d\d-\d\d$/.test(s) ? { ...day, timeZone: "UTC" } : { ...day, hour: "2-digit", minute: "2-digit" });
  };
  const [start, end] = [w.start, w.end].filter(Boolean).map((s) => show(s!));
  return end ? tr("{start} to {end}", { start, end }) : (start ?? "");
}

// Old and new text of a change as lines for the card.
export const diffLines = (before: string, after: string): string[] => [...(before ? before.split("\n").map((l) => `- ${l}`) : []), ...(after ? after.split("\n").map((l) => `+ ${l}`) : [])];

export const fieldProblem = (label: string | null | undefined, value: string) => {
  const name = label?.trim() || tr("This field");
  return value.trim() ? tr("{name} is not valid.", { name }) : tr("{name} is empty. Fill it in.", { name });
};

// One save after the other: two that race can answer out of order and put the older text back.
export function inOrder() {
  let last: Promise<unknown> = Promise.resolve();
  return <T,>(job: () => Promise<T>): Promise<T> => {
    const next = last.then(job, job);
    last = next;
    return next;
  };
}

// A note often opens with its own file name as a heading; the screen already shows that.
export const withoutTitle = (markdown: string, title: string) => markdown.replace(/^\s*#[ \t]+(.*?)[ \t]*(\n|$)/, (all, head) => (head === title.trim() ? "" : all));
