// What the browser gets: chats without their messages (only the open chat loads them), so a click never costs
// megabytes. Pure and browser-safe: the server strips with it, the screen merges with it.
import { toPlainText } from "./markdown.ts";
import type { ChatThread, OpenMuseState } from "./types.ts";

type Thread = Pick<ChatThread, "id" | "messages" | "count" | "preview" | "rev" | "incognito">;

// Changes when messages are added; server ids, so both sides agree.
export const revOf = (messages: ChatThread["messages"]) => `${messages.length}:${messages.at(-1)?.id ?? ""}`;
export const countOf = (t: Thread) => t.count ?? t.messages.length;
export const previewOf = (t: Thread) =>
  t.count !== undefined ? (t.preview ?? "") : toPlainText(t.messages.findLast((m) => m.content)?.content ?? "").slice(0, 160);

// `count` set means: the messages are not here (or are out of date). An empty chat has nothing to load.
export function slimThread<T extends Thread>(t: T): T {
  if (!t.messages.length) return t;
  return { ...t, messages: [], count: t.messages.length, preview: previewOf(t), rev: revOf(t.messages) };
}

// Copies: the state may be a cached object of the store.
export function slimState(s: OpenMuseState): OpenMuseState {
  const { unmigrated: _old, ...rest } = s; // old data kept on disk, never shown
  return { ...rest, threads: s.threads.map(slimThread), deletedBots: (s.deletedBots ?? []).map((x) => ({ ...x, threads: x.threads.map(slimThread) })) };
}

// New state from the server over what the screen has: loaded messages stay (also out of date ones, until they are
// loaded again). `busy`: an answer is streaming here, so this screen knows better. `waiting`: a message the server
// does not have yet, never dropped.
export function mergeThreads(prev: ChatThread[], next: ChatThread[], busy: (id: string) => boolean = () => false, waiting: (messageId: string) => boolean = () => false): ChatThread[] {
  const old = new Map(prev.map((t) => [t.id, t]));
  return next.map((t) => {
    const own = old.get(t.id);
    if (!own) return t;
    if (busy(t.id)) return { ...t, messages: own.messages, count: own.count, preview: own.preview, rev: own.rev };
    if (!own.messages.length) return t;
    if (t.count === undefined) {
      const later = own.messages.filter((m) => waiting(m.id)); // the server's chat is empty
      return later.length ? { ...t, messages: later } : t;
    }
    // Loaded and still the same: nothing to load. `rev` is kept from the server, the screen's own ids differ.
    if (own.count === undefined && (own.rev ?? revOf(own.messages)) === t.rev) return { ...t, messages: own.messages, count: undefined, preview: undefined };
    return { ...t, messages: own.messages };
  });
}

// The words of all chats. A private chat and the system lines are never searched.
export function searchThreads(threads: ChatThread[], query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  // Every word has to be in the title or in one and the same message.
  const hit = (text: string) => ((low) => words.every((w) => low.includes(w)))(text.toLowerCase());
  return threads.filter((t) => !t.incognito && (hit(t.title) || t.messages.some((m) => m.role !== "system" && hit(m.content)))).map((t) => t.id);
}
