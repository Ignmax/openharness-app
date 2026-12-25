// Tasks the owner makes and switches on himself, in DATA_DIR/tasks.json with a log of every run. They run inside the app's own
// server (no cron, no launch agents). The engine is passed in (src/lib/run-once.ts), so node --test can drive this file.
import path from "node:path";
import { createStateStore, DATA_DIR } from "./state-core.ts";
import { mark, tr } from "./i18n.ts";

export interface Schedule {
  kind: "daily" | "weekly" | "open";
  time?: string; // "HH:MM"
  day?: number; // weekly: 0 (Sunday) to 6
}
export interface Task {
  id: string;
  title: string;
  prompt: string;
  botId: string;
  schedule: Schedule | null;
  enabled: boolean;
  since?: number; // switched on or rescheduled: nothing from before this counts as missed
  running?: number;
  last?: { at: number; ok: boolean; threadId: string };
}
export interface TaskRun {
  taskId: string;
  title: string;
  at: number;
  ok: boolean;
  result: string;
  threadId: string;
}
export interface TaskData {
  paused: boolean;
  tasks: Task[];
  log: TaskRun[];
}
export const NEEDS_OK = mark("Needs your OK");
/** Why a run that got an answer still did not succeed: a card of this run ran out or was refused. */
export function refusal(cards: { threadId: string; createdAt: string; status: string }[], threadId: string, since: string): string | null {
  const mine = cards.filter((a) => a.threadId === threadId && a.createdAt >= since);
  if (mine.some((a) => a.status === "expired")) return NEEDS_OK;
  return mine.some((a) => a.status === "denied") ? tr("An approval was not given.") : null;
}
export type Runner = (task: Task, signal: AbortSignal) => Promise<{ ok: boolean; error?: string; threadId: string }>;

export class TaskError extends Error {}
const MAX_TASKS = 30;
const STALE_MS = 30 * 60_000; // a run this old died with its process

const empty = (): TaskData => ({ paused: false, tasks: [], log: [] });
export const taskStore = createStateStore<TaskData>({ file: path.join(DATA_DIR, "tasks.json"), create: empty, restore: (raw) => ({ ...empty(), ...(raw as Partial<TaskData>) }) });

export function parseSchedule(v: unknown): Schedule | null {
  if (v === null || v === undefined) return null;
  const s = v as Schedule;
  if (s.kind === "open") return { kind: "open" };
  if ((s.kind !== "daily" && s.kind !== "weekly") || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time ?? "")) throw new TaskError(tr("Pick a time for this task."));
  if (s.kind === "daily") return { kind: "daily", time: s.time };
  if (!Number.isInteger(s.day) || s.day! < 0 || s.day! > 6) throw new TaskError(tr("Pick a day for this task."));
  return { kind: "weekly", time: s.time, day: s.day };
}

// The last moment at or before `now` that the schedule names, in the Mac's own time.
function slot(s: Schedule, now: number): number {
  const [h, m] = s.time!.split(":").map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  while (d.getTime() > now || (s.kind === "weekly" && d.getDay() !== s.day)) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** A timed task that is due. Several missed times give one run: only the latest one counts. */
export function due(t: Task, now: number): boolean {
  if (!t.enabled || !t.schedule || t.schedule.kind === "open") return false;
  const at = slot(t.schedule, now);
  return at >= (t.since ?? 0) && at > (t.last?.at ?? 0);
}
/** "On app open": at most once a day. */
export const dueOnOpen = (t: Task, now: number) => t.enabled && t.schedule?.kind === "open" && new Date(t.last?.at ?? 0).toDateString() !== new Date(now).toDateString();

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function applyTask(d: TaskData, a: Record<string, unknown>, o: { now: number; id: string }): string {
  const found = () => {
    const t = d.tasks.find((x) => x.id === a.id);
    if (!t) throw new TaskError(tr("This task no longer exists."));
    return t;
  };
  switch (a.action) {
    case "create": {
      if (d.tasks.length >= MAX_TASKS) throw new TaskError(tr("You can have at most {n} tasks.", { n: MAX_TASKS }));
      const title = str(a.title, 60);
      const prompt = str(a.prompt, 4000);
      const botId = str(a.botId, 60);
      if (!title || !prompt || !botId) throw new TaskError(tr("A task needs a name, a bot and what to do."));
      // Always starts switched off, whatever the request says.
      d.tasks.push({ id: `t${o.id}`, title, prompt, botId, schedule: parseSchedule(a.schedule), enabled: false });
      return `t${o.id}`;
    }
    case "update": {
      const t = found();
      if (str(a.title, 60)) t.title = str(a.title, 60);
      if (str(a.prompt, 4000)) t.prompt = str(a.prompt, 4000);
      if (str(a.botId, 60)) t.botId = str(a.botId, 60);
      if ("schedule" in a) t.schedule = parseSchedule(a.schedule);
      const on = typeof a.enabled === "boolean" ? a.enabled : t.enabled;
      if (on && !t.schedule) throw new TaskError(tr("Pick when this task runs first."));
      if (on && (!t.enabled || "schedule" in a)) t.since = o.now;
      t.enabled = on;
      return t.id;
    }
    case "delete":
      d.tasks = d.tasks.filter((x) => x !== found());
      return String(a.id);
    case "stop": {
      d.paused = a.paused !== false;
      if (!d.paused) for (const t of d.tasks) t.since = o.now; // what passed while stopped is not made up
      return "stop";
    }
    default:
      throw new TaskError(tr("Unknown tasks action."));
  }
}

const g = globalThis as { __ohTasks?: { runner?: Runner; abort?: AbortController; timer?: ReturnType<typeof setInterval> } };
const live = (g.__ohTasks ??= {});

/** Stops the run that is going on, for "stop all". */
export const abortRun = () => live.abort?.abort();

/** Runs one task now. Never two at once, also across processes; returns false when another run is going on. */
export async function runTask(id: string, runner: Runner): Promise<boolean> {
  const claimed = taskStore.update((d) => {
    const t = d.tasks.find((x) => x.id === id);
    if (!t) throw new TaskError(tr("This task no longer exists."));
    const now = Date.now();
    if (d.tasks.some((x) => x.running && now - x.running < STALE_MS)) return null;
    t.running = now;
    t.last = { at: now, ok: false, threadId: t.last?.threadId ?? "" };
    return structuredClone(t);
  });
  if (!claimed) return false;
  live.abort = new AbortController();
  let out: { ok: boolean; error?: string; threadId: string };
  try {
    out = await runner(claimed, live.abort.signal);
  } catch (err) {
    out = { ok: false, error: err instanceof Error ? err.message : "failed", threadId: claimed.last!.threadId };
  }
  taskStore.update((d) => {
    const t = d.tasks.find((x) => x.id === id);
    if (t) {
      delete t.running;
      t.last = { at: claimed.running!, ok: out.ok, threadId: out.threadId };
    }
    d.log = [{ taskId: id, title: claimed.title, at: claimed.running!, ok: out.ok, result: out.ok ? "Done" : (out.error ?? tr("Failed")).slice(0, 300), threadId: out.threadId }, ...d.log].slice(0, 200);
  });
  return true;
}

/** One tick: the first due timed task. */
export async function tick(runner: Runner, now = Date.now()) {
  const d = taskStore.load();
  const t = !d.paused && d.tasks.find((x) => due(x, now));
  if (t) await runTask(t.id, runner);
}

export async function runOnOpen(runner: Runner, now = Date.now()) {
  const d = taskStore.load();
  if (d.paused) return;
  for (const t of d.tasks.filter((x) => dueOnOpen(x, now))) {
    if (taskStore.load().paused) return;
    await runTask(t.id, runner);
  }
}

/** Starts the clock once per server; safe to call often. */
export function startTasks(runner: Runner) {
  live.runner = runner;
  if (live.timer) return;
  live.timer = setInterval(() => void tick(live.runner!).catch((err) => console.error("[openharness] task tick:", (err as Error).message)), 60_000);
  live.timer.unref?.();
}
