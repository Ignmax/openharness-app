// Approval cards for the engine's permission requests. Storage, the hard-limit check and the timeout are passed in,
// so node --test can drive it with fake storage (no "@/" imports). Server wiring: src/lib/approvals.ts.
import { safeCard } from "./action-cards.ts";
import { ASK_TOOL, parseAnswers, parseQuestions } from "./questions.ts";
import type { ChatMessage, OpenMuseState, PendingApproval } from "./types";
import { locale, mark, tr } from "./i18n.ts";

type Status = PendingApproval["status"];
export type Verdict = { allow: boolean; message: string; input?: Record<string, unknown> };
type Tool = { threadId: string; toolName: string; input: Record<string, unknown> };

// What the engine reads back as the tool result when it gets no permission.
const DENY_TEXT: Partial<Record<Status, string>> = {
  denied: "De gebruiker heeft dit geweigerd. Probeer het niet opnieuw zonder het eerst te vragen.",
  expired: "Geen akkoord: de vraag is vervallen (gestopt of niet op tijd beantwoord). Probeer het niet opnieuw.",
  blocked: "Geblokkeerd door OpenHarness: dit raakt een harde grens en kan nooit, ook niet met akkoord.",
};
const SKIPPED = "De gebruiker slaat deze vragen over. Ga verder met wat je weet en noem je aannames.";

const timeLabel = () => new Date().toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });

export function createApprovals(deps: {
  load: () => OpenMuseState;
  update: <T>(fn: (s: OpenMuseState) => T) => T;
  blockReason: (toolName: string, input: unknown, cwd: string) => string | null;
  describe: (toolName: string, input: unknown) => { title: string; detail: string };
  timeoutMs: number;
}) {
  const live = new Map<string, { tool: Tool; cwd: string; finish: (status: Status, why: string, answers?: Record<string, string>) => PendingApproval }>();

  function update(id: string, mut: (a: PendingApproval, s: OpenMuseState) => void): PendingApproval | null {
    return deps.update((s) => {
      const a = s.pendingApprovals.find((x) => x.id === id);
      if (!a) return null;
      mut(a, s);
      return { ...a };
    });
  }

  // Saves the card and a chat message that points to it, so the card stays in the thread after a reload.
  function record(o: Tool & { taskId?: string }, status: Status, result?: string) {
    const questions = o.toolName === ASK_TOOL ? parseQuestions(o.input) : undefined;
    const { title, detail } = questions ? { title: tr("Questions"), detail: "" } : deps.describe(o.toolName, o.input);
    const approval: PendingApproval = {
      id: `appr-${globalThis.crypto.randomUUID()}`,
      threadId: o.threadId,
      toolName: o.toolName,
      toolkit: "openharness",
      title,
      description: detail,
      args: {}, // never the full input: a Write can carry a whole file
      // Only a card that waits for an answer: its diff is capped, and the state file holds it.
      ...(status === "pending" && !questions && { card: safeCard(o.toolName, o.input) ?? undefined }),
      status,
      createdAt: new Date().toISOString(),
      result,
      ...(o.taskId && { taskId: o.taskId }),
      ...(questions && { questions }),
    };
    const message: ChatMessage = { id: `msg-${approval.id}`, role: "system", content: "", timestamp: timeLabel(), approvalId: approval.id };
    deps.update((s) => {
      s.pendingApprovals = [...s.pendingApprovals, approval].slice(-200);
      s.threads.find((t) => t.id === o.threadId)?.messages.push(message);
    });
    return { approval, message };
  }

  // A tool call the hook already refused: show it, nothing waits on it.
  function block(o: Tool & { reason: string }) {
    return record(o, "blocked", tr("Hard limit: {reason}", { reason: o.reason }));
  }

  // async: an error while saving the card is a rejected promise, which the engine answers with a refusal.
  async function ask(
    o: Tool & {
      cwd: string;
      signal: AbortSignal;
      timeoutMs?: number | null; // null: wait until decided, stopped, or server restarts (used by background tasks)
      taskId?: string;
      onCreate: (approval: PendingApproval, message: ChatMessage) => void;
      onSettle: (approval: PendingApproval) => void;
    }
  ): Promise<Verdict> {
    const tool = { threadId: o.threadId, toolName: o.toolName, input: o.input, ...(o.taskId && { taskId: o.taskId }) };
    const reason = deps.blockReason(o.toolName, o.input, o.cwd);
    if (reason) {
      const { approval, message } = block({ ...tool, reason });
      o.onCreate(approval, message);
      return { allow: false, message: DENY_TEXT.blocked! };
    }
    if (o.toolName === ASK_TOOL && !parseQuestions(o.input).length) return { allow: false, message: "No valid question." };
    const { approval, message } = record(tool, "pending");
    o.onCreate(approval, message);

    return new Promise((resolve) => {
      let settled: PendingApproval | null = null;
      const limit = o.timeoutMs === undefined ? deps.timeoutMs : o.timeoutMs;
      const timer = limit !== null && limit > 0 ? setTimeout(() => finish("expired", tr("Expired: no answer in time")), limit) : null;
      const onAbort = () => finish("expired", tr("Expired: stopped"));
      function finish(status: Status, why: string, answers?: Record<string, string>): PendingApproval {
        if (settled) return settled;
        live.delete(approval.id);
        if (timer) clearTimeout(timer);
        o.signal.removeEventListener("abort", onAbort);
        settled = { ...approval, status, result: why || undefined };
        try {
          settled = update(approval.id, (a, s) => {
            a.status = status;
            if (answers) a.answers = answers;
            a.result = why || undefined;
            s.approvalsHistory = [
              {
                id: `ah-${approval.id}`,
                toolkit: a.toolkit,
                title: a.title,
                description: a.description,
                policy: status === "allowed_once" ? ("Allowed" as const) : ("Denied" as const),
                timeAgo: mark("Just now"),
                toolName: a.toolName,
                result: why || undefined,
              },
              ...s.approvalsHistory,
            ].slice(0, 200);
          }) ?? settled;
        } catch (err) {
          // The engine must always get an answer, else it waits for minutes. What is not on record does not run.
          console.error("[openharness] Could not save the answer on a card:", err);
          status = "expired";
          settled = { ...settled, status, result: tr("Expired: could not save your answer") };
        }
        resolve(status === "allowed_once" ? { allow: true, message: "", ...(answers && { input: { ...o.input, answers } }) } : { allow: false, message: status === "denied" && approval.questions ? SKIPPED : (DENY_TEXT[status] ?? DENY_TEXT.denied!) });
        o.onSettle(settled);
        return settled;
      }
      live.set(approval.id, { tool, cwd: o.cwd, finish });
      if (o.signal.aborted) onAbort();
      else o.signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  // the owner clicked a button. Hard limits win over Approve. A card nothing waits on any more only expires.
  function decide(id: string, allow: boolean, given?: unknown): { approval: PendingApproval; live: boolean } | { error: string } | null {
    const l = live.get(id);
    if (!l) {
      const a = update(id, (x) => {
        if (x.status === "pending") {
          x.status = "expired";
          x.result = tr("Expired: the engine is no longer waiting for this");
        }
      });
      return a && { approval: a, live: false };
    }
    const questions = l.tool.toolName === ASK_TOOL ? parseQuestions(l.tool.input) : null;
    const answers = questions && allow ? parseAnswers(questions, given) : undefined;
    if (answers === null) return { error: tr("Answer every question first.") };
    const reason = allow ? deps.blockReason(l.tool.toolName, l.tool.input, l.cwd) : null;
    const status: Status = reason ? "blocked" : allow ? "allowed_once" : "denied";
    return { approval: l.finish(status, reason ? tr("Hard limit: {reason}", { reason }) : "", answers), live: true };
  }

  // After a server restart no engine waits on old cards: show them as expired.
  function expireStale() {
    const stale = (a: PendingApproval) => a.status === "pending" && !live.has(a.id);
    if (!deps.load().pendingApprovals.some(stale)) return;
    deps.update((s) => {
      for (const a of s.pendingApprovals.filter(stale)) {
        a.status = "expired";
        a.result = tr("Expired: the server restarted");
      }
    });
  }

  return { ask, block, decide, expireStale };
}
