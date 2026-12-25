// One message without a browser, for tasks. It goes through the chat route itself, so it has exactly the same guard,
// approval cards, permission mode and saving as a chat: never more rights.
import { POST } from "@/app/api/chat/route";
import { applyPersonal } from "@/lib/personal";
import { followRun, stopRun } from "@/lib/run-live";
import { loadState, updateState } from "@/lib/store";
import { refusal, startTasks, type Runner } from "@/lib/tasks";
import { tr } from "@/lib/i18n";

export async function runOnce(o: { threadId: string; text: string; signal?: AbortSignal }): Promise<{ ok: boolean; error?: string }> {
  const res = await POST(
    new Request("http://127.0.0.1:3000/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: o.threadId, content: o.text }),
    }),
  );
  const made = (await res.json()) as { messageId?: string; error?: string };
  if (!res.ok || !made.messageId) return { ok: false, error: made.error };
  const stop = () => stopRun(o.threadId, made.messageId!, false);
  if (o.signal?.aborted) stop();
  o.signal?.addEventListener("abort", stop, { once: true });
  const body = await new Response(followRun(made.messageId)).text(); // the stream ends when the answer does
  const events = body.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; error?: string; stopped?: boolean; thread?: { messages: { content: string; fail?: unknown }[] } });
  const failed = events.find((e) => e.type === "error");
  const done = events.find((e) => e.type === "done");
  const last = done?.thread?.messages.at(-1);
  const reply = last?.content ?? "";
  if (failed || !done) return { ok: false, error: failed?.error ?? tr("No answer.") };
  if (done.stopped || o.signal?.aborted) return { ok: false, error: tr("Stopped.") };
  return last?.fail || ["Error from", tr("Error from the local engine:"), tr("Error from the free model:")].some((p) => reply.startsWith(p)) ? { ok: false, error: reply.slice(0, 300) } : { ok: true };
}

// A task has its own chat; every run starts with an empty context.
function taskThread(task: { id: string; title: string; botId: string }): string {
  return updateState((s) => {
    const o = { now: Date.now(), id: `${Date.now().toString(36)}t` };
    const old = s.threads.find((t) => t.task === task.id);
    if (old?.bots?.includes(task.botId)) return applyPersonal(s, { action: "chat.fresh", id: old.id }, o);
    const id = applyPersonal(s, { action: "chat.create", bots: [task.botId], title: task.title }, o);
    s.threads.find((t) => t.id === id)!.task = task.id;
    return id;
  });
}

export const taskRunner: Runner = async (task, signal) => {
  const threadId = taskThread(task);
  const since = new Date().toISOString();
  const out = await runOnce({ threadId, text: task.prompt, signal });
  // A card that ran out or was refused is the reason, also when an answer came.
  const refused = !signal.aborted ? refusal(loadState().pendingApprovals, threadId, since) : null;
  return { ...out, ...(refused && { ok: false, error: refused }), threadId };
};

export const startTaskRunner = () => startTasks(taskRunner);
