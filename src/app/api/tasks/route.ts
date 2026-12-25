import { loadState } from "@/lib/store";
import { NextResponse } from "next/server";
import { sanitizeErrorMessage } from "@/lib/security";
import { startTaskRunner, taskRunner } from "@/lib/run-once";
import { abortRun, applyTask, runOnOpen, runTask, TaskError, taskStore } from "@/lib/tasks";
import { tr } from "@/lib/i18n";

const reply = (id?: string) => {
  const d = taskStore.load();
  return NextResponse.json({ items: d.tasks, log: d.log, paused: d.paused, id });
};

export async function GET() {
  loadState(); // sets the language before the first tr()
  startTaskRunner();
  return reply();
}

// Runs go on in the background: the caller reads the result from the log.
const later = (p: Promise<unknown>) => void p.catch((err) => console.error("[openharness] task:", (err as Error).message));

export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const a = (await req.json()) as Record<string, unknown>;
    startTaskRunner();
    if (a.action === "open") {
      later(runOnOpen(taskRunner));
      return reply();
    }
    if (a.action === "run") {
      const d = taskStore.load();
      if (!d.tasks.some((t) => t.id === a.id)) throw new TaskError(tr("This task no longer exists."));
      if (d.tasks.some((t) => t.running && Date.now() - t.running < 30 * 60_000)) throw new TaskError(tr("Another task is running."));
      later(runTask(String(a.id), taskRunner));
      return reply(String(a.id));
    }
    const id = taskStore.update((d) => applyTask(d, a, { now: Date.now(), id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }));
    if (a.action === "stop" && a.paused !== false) abortRun();
    return reply(id);
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: err instanceof TaskError || err instanceof SyntaxError ? 400 : 500 });
  }
}
