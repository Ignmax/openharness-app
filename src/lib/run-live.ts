// Answers that are being made, by the message they answer. They belong to the server: a page only follows one, so a
// reload, a closed window or a lost connection never stops it. No imports, so node --test loads it as it is.
export type RunEvent = { type: string; [k: string]: unknown };

interface Run {
  threadId: string;
  messageId: string;
  abort: AbortController;
  log: RunEvent[]; // what a page that comes later has to hear; pieces of text are joined
  followers: Set<(e: RunEvent | null) => void>;
  done: boolean;
}

const KEEP_MS = 60_000; // a finished answer can still be followed this long (a quick one ends before the page asks)
const g = globalThis as typeof globalThis & { __ohRuns?: Map<string, Run> };
// One per server process: Next can load this module once per route bundle.
const runs = () => (g.__ohRuns ??= new Map());

function tell(run: Run, e: RunEvent) {
  // Waiting and "doing this" only count as long as they are the newest.
  if (e.type !== "queued") run.log = run.log.filter((x) => x.type !== "queued" && (e.type !== "activity" || x.type !== "activity"));
  else run.log = run.log.filter((x) => x.type !== "queued");
  const last = run.log.at(-1);
  if (e.type === "delta" && last?.type === "delta") run.log[run.log.length - 1] = { type: "delta", text: `${last.text}${e.text}` };
  else run.log.push(e);
  for (const f of run.followers) f(e);
}

const LAST = new Set(["done", "error", "dropped", "gone"]);

function end(run: Run) {
  // A follower is always told that this was the end; without a word it would ask again.
  if (!LAST.has(run.log.at(-1)?.type ?? "")) tell(run, { type: "gone" });
  run.done = true;
  for (const f of [...run.followers]) f(null);
  run.followers.clear();
}

// `work` makes the answer. It goes on whether anyone follows or not; only `abort` stops it.
export function startRun(threadId: string, messageId: string, work: (send: (e: RunEvent) => void, abort: AbortController) => Promise<void>): void {
  const run: Run = { threadId, messageId, abort: new AbortController(), log: [], followers: new Set(), done: false };
  runs().set(messageId, run);
  void work((e) => tell(run, e), run.abort)
    .catch((err) => tell(run, { type: "error", error: err instanceof Error ? err.message : String(err) }))
    .finally(() => {
      end(run);
      setTimeout(() => runs().get(messageId) === run && runs().delete(messageId), KEEP_MS).unref?.();
    });
}

// Everything so far, then live. Closing the stream only stops listening.
export function followRun(messageId: string): ReadableStream<Uint8Array> | null {
  const run = runs().get(messageId);
  if (!run) return null;
  const encoder = new TextEncoder();
  let follower: ((e: RunEvent | null) => void) | undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      follower = (e) => {
        try {
          if (e) controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
          else controller.close();
        } catch {
          run.followers.delete(follower!); // the page is gone
        }
      };
      for (const e of run.log) follower(e);
      if (run.done) follower(null);
      else run.followers.add(follower);
    },
    cancel() {
      if (follower) run.followers.delete(follower);
    },
  });
}

export const listRuns = () =>
  [...runs().values()].filter((r) => !r.done).map((r) => ({ threadId: r.threadId, messageId: r.messageId, waiting: r.log.at(-1)?.type === "queued" }));

// Stop. `drop`: a message that never had its turn is taken out of the chat again (the run reads the reason).
export function stopRun(threadId: string, messageId: string, drop: boolean): boolean {
  const run = runs().get(messageId);
  if (!run || run.threadId !== threadId || run.done) return false;
  run.abort.abort(drop ? "drop" : "stop");
  return true;
}

// The chat is removed or closed: stop all of it and keep none of its words in memory.
export function stopThread(threadId: string): void {
  for (const run of [...runs().values()].filter((r) => r.threadId === threadId)) {
    runs().delete(run.messageId);
    end(run);
    run.abort.abort("stop");
  }
}
