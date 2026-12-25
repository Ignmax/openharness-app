"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  ChatMessage,
  CompanionProfile,
  OpenMuseState,
  PendingApproval,
  RuntimeSettings,
  WorkspaceFiles,
} from "@/lib/types";
import type { HudStats } from "@/lib/hud";
import { stopTargets } from "./personal/picker";
import { mergeThreads, revOf } from "@/lib/slim";
import { watchIdle } from "@/lib/ui-u2";
import type { Limits } from "@/lib/claude-stream";
import { MAIN_ACCOUNT, type EngineSettings } from "@/lib/models";
import { macFeel } from "@/lib/mac-feel";
import { mark, lang, setLang, tr } from "@/lib/i18n";
import { saveDraft } from "./personal/drafts";
import { PersonalApp, type ShellMode } from "./personal/PersonalApp";

interface OpenHarnessAppProps {
  initialState: OpenMuseState;
  initialWorkspace: WorkspaceFiles;
}

const MODE_STORAGE = "oh-mode";
const LIMITS_STORAGE = "oh-limits"; // last known plan limits, so the ring is not empty after a restart
const STATS_STORAGE = "oh-stats"; // context size per chat
const COMPACT_STORAGE = "oh-autocompact";

const stored = <T,>(key: string, empty: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? empty;
  } catch {
    return empty;
  }
};
const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

// Messages the server has not confirmed yet, kept over a reload. Never those of a private chat.
const UNSENT_STORAGE = "oh-unsent";
type Unsent = Record<string, { threadId: string; content: string; title?: string }>;
const unsent = (change?: (all: Unsent) => void): Unsent => {
  try {
    const all = JSON.parse(sessionStorage.getItem(UNSENT_STORAGE) || "{}") as Unsent;
    if (change) (change(all), sessionStorage.setItem(UNSENT_STORAGE, JSON.stringify(all)));
    return all;
  } catch {
    return {};
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const timeNow = () => new Date().toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" });

type Thread = OpenMuseState["threads"][number];
// One message on its way. `posted`: sent to the server, `accepted`: the server saved it.
type Job = { id: string; controller: AbortController; posted: boolean; accepted: boolean; waiting: boolean; stop?: "drop" | "stop" };
type StreamEvent = {
  type?: string;
  text?: string;
  sub?: boolean;
  thread?: Thread | null;
  content?: string;
  memory?: string;
  stopped?: boolean;
  error?: string;
  approval?: PendingApproval;
  message?: ChatMessage;
  limits?: Limits;
  account?: string; // the login these limits belong to
  hud?: Omit<HudStats, "sessionCostUsd">;
};

export function OpenHarnessApp({ initialState, initialWorkspace }: OpenHarnessAppProps) {
  const [state, setState] = useState<OpenMuseState>(initialState);
  const [workspace, setWorkspace] = useState<WorkspaceFiles>(initialWorkspace);
  const stateRef = useRef(state);
  stateRef.current = state;
  const language = (state.settings as EngineSettings).language;
  setLang(language); // before anything below draws its text
  useEffect(() => void (document.documentElement.lang = lang()), [language]);

  const [mode, setMode] = useState<ShellMode>("personal");
  const [freeOn, setFreeOn] = useState(false); // FreeLLMAPI has a key on the server
  const freeModels = freeOn ? state.settings.freeModels : [];
  const [hudStats, setHudStats] = useState<Record<string, HudStats>>({});
  const [limits, setLimits] = useState<Record<string, Limits>>({}); // per Claude login
  const [autocompact, setAutocompact] = useState("auto");
  const [engineOk, setEngineOk] = useState<boolean | null>(null);

  const [runningIds, setRunningIds] = useState<string[]>([]);
  const [activityByThread, setActivityByThread] = useState<Record<string, string>>({});
  const [liveReply, setLiveReply] = useState<{ id: string; text: string } | null>(null);
  const savingRef = useRef<Promise<unknown>>(Promise.resolve()); // a model or mode picked just before Send counts
  const threadQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  // Every message that is on its way, per chat.
  const jobsRef = useRef<Map<string, Set<Job>>>(new Map());
  const followingRef = useRef<Set<string>>(new Set());
  const [waitingIds, setWaitingIds] = useState<string[]>([]);
  const waitingRef = useRef<Set<string>>(new Set());
  const [restore, setRestore] = useState<Record<string, { text: string }>>({});
  const loadingRef = useRef<Map<string, Promise<void>>>(new Map());
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const etagRef = useRef("");
  const giveBack = (threadId: string, text: string) =>
    setRestore((prev) => ({ ...prev, [threadId]: { text: prev[threadId] ? `${prev[threadId].text}\n\n${text}` : text } }));
  const [engineNotice, setEngineNotice] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);

  useEffect(() => watchIdle(), []);
  // Tasks that run "when the app opens"; only ones the owner switched on.
  useEffect(() => {
    fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "open" }) }).catch(() => {});
  }, []);

  // Restore saved client preferences after hydration.
  useEffect(() => {
    try {
      localStorage.setItem(MODE_STORAGE, "personal");
    } catch {}
    const now = Date.now() / 1000;
    const l = stateRef.current.limits ?? stored<Limits | null>(LIMITS_STORAGE, null);
    const known: Record<string, Limits> = { ...(l && { [MAIN_ACCOUNT]: l }), ...stateRef.current.accountLimits };
    const fresh = (w: Limits["fiveHour"]) => (w?.resetsAt && w.resetsAt > now ? w : null);
    setLimits(Object.fromEntries(Object.entries(known).map(([login, x]) => [login, { fiveHour: fresh(x.fiveHour), sevenDay: fresh(x.sevenDay) }])));
    setHudStats(stored(STATS_STORAGE, {}));
    setAutocompact(stored(COMPACT_STORAGE, "auto"));
    // Answers go on over a reload. A message that was still on its way is sent again under its own id, which the
    // server saves and answers only once. Taken out at once: this can run twice.
    const left = Object.entries(unsent());
    unsent((all) => left.forEach(([key]) => delete all[key]));
    void attach().then((running) => {
      for (const [key, m] of left) if (!running.includes(key)) void handleSendMessage(m.threadId, m.content, m.title, key);
    });
  }, []);
  useEffect(() => ((window as unknown as { __TAURI__?: unknown }).__TAURI__ ? macFeel() : undefined), []); // the class is-tauri is set in ui-boot.ts

  const changeMode = (_m: ShellMode) => {
    setMode("personal");
    try {
      localStorage.setItem(MODE_STORAGE, "personal");
    } catch {}
  };

  const answering = (id: string) => [...(jobsRef.current.get(id) ?? [])].some((j) => j.accepted);

  // New server state over the loaded messages (src/lib/slim.ts).
  const applyState = (next: OpenMuseState) =>
    setState((prev) => ({ ...next, threads: mergeThreads(prev.threads, next.threads, answering, (id) => waitingRef.current.has(id)) }));

  const refresh = async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store", headers: etagRef.current ? { "If-None-Match": etagRef.current } : {} });
      if (!res.ok) return; // 304: nothing changed
      const d = await res.json();
      etagRef.current = res.headers.get("etag") ?? "";
      applyState(d.state);
      setWorkspace(d.workspace);
    } catch {}
  };

  // The messages of one chat, when it is opened or the server has newer ones.
  const loadThread = (id: string): Promise<void> => {
    const current = () => stateRef.current.threads.find((t) => t.id === id);
    let job = loadingRef.current.get(id);
    if (job) return job;
    job = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = current();
        if (before?.count === undefined) return;
        const res = await fetch(`/api/state?thread=${encodeURIComponent(id)}`);
        if (res.status === 404) return refresh(); // deleted meanwhile (a private chat closed by a reload)
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { thread } = (await res.json()) as { thread: OpenMuseState["threads"][number] };
        if (current()?.rev !== before.rev) continue; // changed while loading
        if (answering(id)) return; // the stream brings the whole chat
        setLoadFailed(null);
        setState((prev) => ({
          ...prev,
          threads: prev.threads.map((t) =>
            t.id === id
              ? { ...t, messages: [...thread.messages, ...t.messages.filter((m) => waitingRef.current.has(m.id) && !thread.messages.some((x) => x.id === m.id))], count: undefined, preview: undefined, rev: revOf(thread.messages) }
              : t
          ),
        }));
        return;
      }
    })()
      .catch(() => setLoadFailed(id))
      .finally(() => loadingRef.current.delete(id));
    loadingRef.current.set(id, job);
    return job;
  };

  // Reload state when returning to this window (e.g., after changes in another tab).
  useEffect(() => {
    let last = 0;
    const onFocus = () => {
      if (Date.now() - last < 5000) return;
      last = Date.now();
      void refresh().then(attach);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // Session token lives in server memory; a restart turns /api calls into 401.
  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const res = await original(input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (res.status === 401 && new URL(url, window.location.href).pathname.startsWith("/api/")) {
        setNeedsReload(true);
      }
      return res;
    };
    return () => {
      window.fetch = original;
    };
  }, []);

  // Login check at startup: `claude auth status` via /api/engine (no model call, no plan limit).
  useEffect(() => {
    fetch("/api/engine")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setEngineOk(d.loggedIn === true);
        setFreeOn(d.freeModels === true);
        // Not logged in needs no notice: the setup chat, Providers and the answer in the chat say so.
        if (d.loggedIn && d.expiresAt && new Date(d.expiresAt).getTime() - Date.now() < 24 * 60 * 60 * 1000) {
          setEngineNotice(mark("Your Claude login expires within a day. Log in again in Terminal with claude and /login."));
        }
      })
      .catch(() => {});
  }, []);

  const handlePersonal = async (a: Record<string, unknown>): Promise<{ id?: string; error?: string }> => {
    try {
      const res = await fetch("/api/personal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(a),
      });
      const data = await res.json();
      if (!res.ok) return { error: data.error || tr("Saving failed.") };
      setWorkspace(data.workspace);
      applyState(data.state);
      return { id: data.id };
    } catch {
      return { error: tr("Lost the connection to the app.") };
    }
  };

  const handleCodeFolder = async (a: Record<string, unknown>): Promise<{ id?: string; error?: string }> => {
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(a),
      });
      const data = await res.json();
      if (!res.ok) return { error: data.error || tr("Saving failed.") };
      if (Array.isArray(data.items)) {
        const byId = new Map<string, OpenMuseState["projects"][number]>(
          data.items.map((x: OpenMuseState["projects"][number]) => [x.id, x]),
        );
        setState((prev) => ({
          ...prev,
          projects: prev.projects.map((p) => byId.get(p.id) ?? p),
        }));
      }
      return { id: data.id };
    } catch {
      return { error: tr("Lost the connection to the app.") };
    }
  };

  const editThread = (threadId: string, change: (t: Thread) => Thread) =>
    setState((prev) => ({ ...prev, threads: prev.threads.map((t) => (t.id === threadId ? change(t) : t)) }));
  const setThreadActivity = (threadId: string, txt: string) =>
    setActivityByThread((prev) => ((prev[threadId] ?? "") === txt ? prev : txt ? { ...prev, [threadId]: txt } : (({ [threadId]: _gone, ...rest }) => rest)(prev)));
  const markWaiting = (threadId: string, job: Job, on: boolean) => {
    if (on === job.waiting) return;
    job.waiting = on;
    if (on) waitingRef.current.add(job.id);
    else waitingRef.current.delete(job.id);
    setWaitingIds([...waitingRef.current]);
    setThreadActivity(threadId, on ? tr("Waiting for another answer") : "");
  };
  const addJob = (threadId: string, job: Job) => {
    jobsRef.current.set(threadId, (jobsRef.current.get(threadId) ?? new Set()).add(job));
    setRunningIds([...jobsRef.current.keys()]);
  };
  const endJob = (threadId: string, job: Job) => {
    markWaiting(threadId, job, false);
    const jobs = jobsRef.current.get(threadId);
    jobs?.delete(job);
    if (!jobs?.size) {
      jobsRef.current.delete(threadId);
      setThreadActivity(threadId, "");
    }
    setRunningIds([...jobsRef.current.keys()]);
  };

  // The chat as the server has it now.
  const reloadThread = async (threadId: string) => {
    const res = await fetch(`/api/state?thread=${encodeURIComponent(threadId)}`).catch(() => null);
    if (res?.status === 404) return refresh();
    if (!res?.ok) return;
    const { thread } = (await res.json()) as { thread: Thread };
    editThread(threadId, () => ({ ...thread, rev: revOf(thread.messages) }));
  };

  // Reads one answer until it is done. The server makes it whether anyone reads or not, so after a lost connection
  // this simply asks again and hears it from the start.
  const follow = async (threadId: string, job: Job) => {
    const streamId = `stream-${job.id}`;
    // Messages that wait stay under the answer that is being made.
    const place = (messages: ChatMessage[], add: ChatMessage, before?: string) => {
      const own = messages.findIndex((m) => m.id === job.id);
      let at = before ? messages.findIndex((m) => m.id === before) : -1;
      if (at < 0) at = messages.findIndex((m, i) => i > own && m.id !== job.id && waitingRef.current.has(m.id));
      return at < 0 ? [...messages, add] : [...messages.slice(0, at), add, ...messages.slice(at)];
    };
    const appendToStream = (text: string, replace = false) =>
      editThread(threadId, (t) => ({
        ...t,
        messages: t.messages.some((m) => m.id === streamId)
          ? t.messages.map((m) => (m.id === streamId ? { ...m, content: replace ? text : m.content + text } : m))
          : place(t.messages, { id: streamId, role: "assistant", content: text, timestamp: timeNow() }),
      }));

    // Tokens come in faster than the screen needs them: draw them together. A timer, so a hidden window goes on too.
    let held = "";
    let holding: ReturnType<typeof setTimeout> | undefined;
    const flushStream = () => {
      clearTimeout(holding);
      holding = undefined;
      const text = held;
      held = "";
      if (text) appendToStream(text);
    };
    const streamDelta = (text: string) => {
      held += text;
      holding ??= setTimeout(flushStream, 50);
    };

    const upsertApproval = (approval: PendingApproval) =>
      setState((prev) => ({
        ...prev,
        pendingApprovals: prev.pendingApprovals.some((a) => a.id === approval.id)
          ? prev.pendingApprovals.map((a) => (a.id === approval.id ? approval : a))
          : [...prev.pendingApprovals, approval],
      }));
    const insertCardMessage = (message: ChatMessage) =>
      editThread(threadId, (t) => (t.messages.some((m) => m.id === message.id) ? t : { ...t, messages: place(t.messages, message, streamId) }));

    // The server's chat with the answer in it: the screen's id of the answer stays (no redraw), waiting ones too.
    const takeThread = (final: Thread) =>
      editThread(threadId, (t) => {
        const messages = [...final.messages];
        const own = messages.findIndex((m) => m.id === job.id);
        const answer = own < 0 ? -1 : messages.findIndex((m, i) => i > own && m.role === "assistant" && !m.approvalId);
        // A failed answer keeps its own id: "Try again" sends it to the server.
        if (answer >= 0 && !messages[answer].fail && t.messages.some((m) => m.id === streamId)) messages[answer] = { ...messages[answer], id: streamId };
        const later = t.messages.filter((m) => waitingRef.current.has(m.id) && !final.messages.some((x) => x.id === m.id));
        return { ...final, messages: [...messages, ...later], rev: revOf(final.messages) };
      });

    // True: the last word about this answer.
    const hear = async (ev: StreamEvent): Promise<boolean> => {
      // Another answer is running: the server keeps this one in line.
      if (ev.type === "queued") {
        markWaiting(threadId, job, true);
        return false;
      }
      markWaiting(threadId, job, false);
      if (ev.type === "delta" && ev.text) {
        setThreadActivity(threadId, "");
        streamDelta(ev.text);
        return false;
      }
      if (ev.type === "activity") {
        setThreadActivity(threadId, ev.text ? (ev.sub ? tr("Helper: {text}", { text: ev.text }) : ev.text) : "");
        return false;
      }
      flushStream(); // everything else comes after the text before it
      if (ev.type === "approval" && ev.approval && ev.message) {
        upsertApproval(ev.approval);
        insertCardMessage(ev.message);
      } else if (ev.type === "approval_update" && ev.approval) {
        upsertApproval(ev.approval);
      } else if (ev.type === "limits" && ev.limits) {
        const [login, now] = [ev.account ?? MAIN_ACCOUNT, ev.limits];
        setLimits((all) => ({ ...all, [login]: now }));
        if (login === MAIN_ACCOUNT) store(LIMITS_STORAGE, now);
      } else if (ev.type === "done") {
        const h = ev.hud;
        if (h)
          setHudStats((prev) => {
            const old = prev[threadId];
            // A stopped or failed answer reports no context: the last known one stays.
            const next = { ...prev, [threadId]: { ...h, contextTokens: (h.contextTokens || old?.contextTokens) ?? null, contextWindow: h.contextWindow ?? old?.contextWindow ?? null, sessionCostUsd: (old?.sessionCostUsd ?? 0) + (h.costUsd ?? 0) } };
            store(STATS_STORAGE, next);
            return next;
          });
        if (typeof ev.memory === "string") setWorkspace((prev) => ({ ...prev, memory: ev.memory! }));
        if (ev.thread && !ev.stopped) {
          const own = ev.thread.messages.findIndex((m) => m.id === job.id);
          const reply = ev.thread.messages.find((m, i) => i > own && m.role === "assistant" && m.content && !m.approvalId);
          if (reply) setLiveReply({ id: reply.id, text: reply.content });
        }
        if (ev.thread) takeThread(ev.thread);
        return true;
      } else if (ev.type === "error") {
        if (ev.thread) takeThread(ev.thread);
        else appendToStream(tr("Error from the local engine: {error}", { error: ev.error || tr("unknown") }), true);
        return true;
      } else if (ev.type === "dropped") {
        // Stopped while it waited: the words go back into the box.
        if (ev.thread) takeThread(ev.thread);
        if (ev.content && job.stop === "drop") giveBack(threadId, ev.content);
        return true;
      } else if (ev.type === "gone") {
        await reloadThread(threadId);
        return true;
      }
      return false;
    };

    for (let tries = 0; ; ) {
      let inLine = false;
      try {
        const res = await fetch(`/api/chat?message=${job.id}`, { cache: "no-store" });
        if (res.status === 404) return reloadThread(threadId); // finished long ago, or the server restarted
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        // It is told from the start again.
        clearTimeout(holding);
        holding = undefined;
        held = "";
        editThread(threadId, (t) => ({ ...t, messages: t.messages.filter((m) => m.id !== streamId) }));
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            if (!line.trim()) continue;
            let ev: StreamEvent;
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            tries = 0;
            if (await hear(ev)) return;
            inLine ||= ev.type === "queued";
          }
          // A browser has only about six connections to the app: a message in line looks again instead of holding one.
          if (inLine && job.waiting) {
            void reader.cancel();
            break;
          }
        }
      } catch {}
      flushStream();
      if (inLine && job.waiting) {
        await sleep(1500);
        continue;
      }
      if (++tries > 6) return appendToStream(tr("Lost the connection to the local engine."));
      await sleep(Math.min(500 * 2 ** tries, 8000));
    }
  };

  const postStop = (threadId: string, job: Job) =>
    fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stop: true, threadId, messageId: job.id, drop: job.stop === "drop" }) }).catch(() => {});
  const stopJob = (threadId: string, job: Job, drop: boolean) => {
    if (!job.posted) return job.controller.abort(); // it never reaches the server
    job.stop = drop ? "drop" : "stop";
    if (job.accepted) void postStop(threadId, job); // not saved yet: sent as soon as it is
  };

  // Answers that are being made and that this page does not follow yet: after a reload, or asked for in another
  // window. Returns their messages.
  const attach = async (): Promise<string[]> => {
    try {
      const res = await fetch("/api/chat", { cache: "no-store" });
      const { runs } = (await res.json()) as { runs: { threadId: string; messageId: string; waiting: boolean }[] };
      for (const r of runs) {
        if (followingRef.current.has(r.messageId) || [...(jobsRef.current.get(r.threadId) ?? [])].some((j) => j.id === r.messageId)) continue;
        followingRef.current.add(r.messageId);
        void (async () => {
          if (!stateRef.current.threads.some((t) => t.id === r.threadId)) await refresh();
          await loadThread(r.threadId); // before the job: an answering chat is not loaded any more
          const job: Job = { id: r.messageId, controller: new AbortController(), posted: true, accepted: true, waiting: false };
          addJob(r.threadId, job);
          try {
            markWaiting(r.threadId, job, r.waiting);
            await follow(r.threadId, job);
          } finally {
            endJob(r.threadId, job);
          }
        })().finally(() => followingRef.current.delete(r.messageId));
      }
      return runs.map((r) => r.messageId);
    } catch {
      return [];
    }
  };

  const handleSendMessage = async (threadId: string, content: string, title?: string, id?: string) => {
    // A new message interrupts the answer; one that is still waiting keeps its place.
    for (const j of jobsRef.current.get(threadId) ?? []) if (j.accepted && !j.waiting) stopJob(threadId, j, false);
    const job: Job = { id: id ?? `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, controller: new AbortController(), posted: false, accepted: false, waiting: false };
    addJob(threadId, job);
    const removeOwn = () => editThread(threadId, (t) => ({ ...t, messages: t.messages.filter((m) => m.id !== job.id) }));
    const fail = (text: string) => {
      removeOwn();
      giveBack(threadId, content); // not saved, so the words go back into the box
      editThread(threadId, (t) => ({ ...t, messages: [...t.messages, { id: `err-${Date.now()}`, role: "assistant", content: text, timestamp: timeNow() }] }));
    };
    try {
      await loadThread(threadId);
      editThread(threadId, (t) => (t.messages.some((m) => m.id === job.id) ? t : { ...t, updatedAt: "Just now", messages: [...t.messages, { id: job.id, role: "user", content, timestamp: timeNow() }] }));
      await savingRef.current;
      const post = async () => {
        if (job.controller.signal.aborted) return null; // Stop came first
        job.posted = true;
        const thread = stateRef.current.threads.find((t) => t.id === threadId);
        const limit = stored(COMPACT_STORAGE, "auto"); // a repeat after a reload runs before the state is restored
        // Only until the server has it: kept here over a reload.
        if (!thread?.incognito) unsent((all) => (all[job.id] = { threadId, content, title }));
        for (let attempt = 0; ; attempt++) {
          try {
            return await fetch("/api/chat", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ threadId, content, id: job.id, createSideChatTitle: thread?.incognito ? undefined : title, autocompact: limit === "auto" ? undefined : limit }),
            });
          } catch (err) {
            if (attempt === 2) throw err; // the id makes sending again harmless
            await sleep(1000 * (attempt + 1));
          }
        }
      };
      // In the order they were typed.
      const sent = (threadQueuesRef.current.get(threadId) ?? Promise.resolve()).then(post);
      threadQueuesRef.current.set(threadId, sent.then(() => {}, () => {}));
      const res = await sent;
      unsent((all) => delete all[job.id]);
      if (!res) {
        removeOwn();
        return giveBack(threadId, content);
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        return fail(tr("Connection error ({code}): {error}", { code: res.status, error: data.error || tr("Something went wrong.") }));
      }
      job.accepted = true;
      if (job.stop) void postStop(threadId, job);
      await follow(threadId, job);
    } catch {
      unsent((all) => delete all[job.id]); // it goes back into the box
      fail(tr("Lost the connection to the local engine."));
    } finally {
      endJob(threadId, job);
    }
  };

  // The same question again, with the model and account this chat has now. The failed answer goes only when the server took it.
  const handleRetry = async (threadId: string, answerId: string): Promise<string | null> => {
    await savingRef.current;
    const limit = stored(COMPACT_STORAGE, "auto");
    let messageId: string;
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ threadId, retry: answerId, autocompact: limit === "auto" ? undefined : limit }) });
      const data = (await res.json().catch(() => ({}))) as { messageId?: string; error?: string };
      if (!res.ok || !data.messageId) return data.error || tr("Trying again did not work.");
      messageId = data.messageId;
    } catch {
      return tr("Lost the connection to the app.");
    }
    editThread(threadId, (t) => ({ ...t, messages: t.messages.filter((m) => m.id !== answerId) }));
    if (followingRef.current.has(messageId)) return null;
    followingRef.current.add(messageId);
    const job: Job = { id: messageId, controller: new AbortController(), posted: true, accepted: true, waiting: false };
    addJob(threadId, job);
    void follow(threadId, job).finally(() => (endJob(threadId, job), followingRef.current.delete(messageId)));
    return null;
  };

  const handleStopChat = (threadId: string) => {
    for (const j of stopTargets([...(jobsRef.current.get(threadId) ?? [])])) stopJob(threadId, j, true);
  };

  const decidingRef = useRef<Set<string>>(new Set());
  const handleApproveAction = async (approvalId: string, decision: "deny" | "allow_once", answers?: Record<string, string>) => {
    if (decidingRef.current.has(approvalId)) return; // one answer per card, also on a double click
    decidingRef.current.add(approvalId);
    const res = await fetch("/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approvalId, decision, answers }),
    }).finally(() => decidingRef.current.delete(approvalId));
    const data = await res.json().catch(() => ({}));
    if (data.approval) {
      setState((prev) => ({
        ...prev,
        pendingApprovals: prev.pendingApprovals.map((a) => (a.id === approvalId ? data.approval : a)),
        approvalsHistory: data.approvalsHistory || prev.approvalsHistory,
      }));
    }
  };

  const handleSaveSettings = async (payload: {
    companion?: Partial<CompanionProfile>;
    settings?: Partial<RuntimeSettings>;
  }): Promise<string | null> => {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      setState((prev) => ({
        ...prev,
        companion: data.companion || prev.companion,
        settings: data.settings || prev.settings,
      }));
      return null;
    }
    return (await res.json().catch(() => null))?.error ?? tr("Saving failed.");
  };

  // The context as the server saved it, so the pill is there after a reload and in every window.
  const statsByChat = { ...hudStats };
  for (const t of state.threads) if (t.hud) statsByChat[t.id] = { ...t.hud, sessionCostUsd: hudStats[t.id]?.sessionCostUsd ?? 0 };

  return (
    <>
      {needsReload && (
        <div
          role="alert"
          className="oh2-vars fixed top-16 left-1/2 z-[60] flex w-max max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-3xl border border-[var(--line)] bg-[var(--pop)] py-1.5 pr-1.5 pl-4 text-[13px] text-[var(--ink)] shadow-[0_6px_20px_var(--shadow-color)]"
        >
          {tr("The server restarted. Reload the page.")}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-[30px] rounded-full bg-[var(--accent)] px-3.5 text-[12px] font-semibold text-[var(--on-accent)] cursor-pointer"
          >
            {tr("Reload")}
          </button>
        </div>
      )}
      {engineNotice && !needsReload && (
        <div
          role="status"
          className="oh2-vars fixed top-16 left-1/2 z-[60] flex w-max max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-3xl border border-[var(--line)] bg-[var(--pop)] py-1.5 pr-1.5 pl-4 text-[13px] text-[var(--ink)] shadow-[0_6px_20px_var(--shadow-color)]"
        >
          {tr(engineNotice)}
          <button
            type="button"
            onClick={() => setEngineNotice(null)}
            className="h-[30px] rounded-full px-3 text-[12px] text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--ink)] cursor-pointer"
          >
            {tr("Close")}
          </button>
        </div>
      )}
      <PersonalApp
        onRefresh={refresh}
        onLoad={(id) => void loadThread(id)}
        loadFailed={loadFailed}
        waitingIds={waitingIds}
        restore={restore}
        onRestored={(id) => setRestore(({ [id]: _done, ...rest }) => rest)}
        activityByThread={activityByThread}
        liveReply={liveReply}
        onSettings={(settings) => handleSaveSettings({ settings })}
        onIdea={async (a) => {
          try {
            const res = await fetch("/api/ideas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) });
            const data = await res.json();
            if (!res.ok) return data.error || tr("Saving failed.");
            setState((prev) => ({ ...prev, ideas: data.ideas }));
            return null;
          } catch {
            return tr("Lost the connection to the app.");
          }
        }}
        mode={mode}
        onMode={changeMode}
        state={state}
        memory={workspace.memory}
        act={async (a) => {
          const saving = handlePersonal(a);
          savingRef.current = saving;
          const r = await saving;
          if (!r.error && a.action === "chat.delete") saveDraft(String(a.id), "");
          if (!r.error && (a.action === "chat.fresh" || a.action === "chat.delete"))
            setHudStats((prev) => {
              const { [String(a.id)]: _gone, ...next } = prev;
              store(STATS_STORAGE, next);
              return next;
            });
          return r;
        }}
        onCodeFolder={async (a) => {
          const saving = handleCodeFolder(a);
          savingRef.current = saving;
          return await saving;
        }}
        runningIds={runningIds}
        onSend={handleSendMessage}
        onRetry={handleRetry}
        onStop={handleStopChat}
        onApprove={handleApproveAction}
        onFavorites={(favoriteModels) => handleSaveSettings({ settings: { favoriteModels } })}
        hudStats={statsByChat}
        limit={autocompact}
        onLimit={(v) => {
          setAutocompact(v);
          store(COMPACT_STORAGE, v);
        }}
        limits={limits}
        engineOk={engineOk}
        freeOn={freeOn}
        freeModels={freeModels}
        onSaveFreeModels={(models) => handleSaveSettings({ settings: { freeModels: models } })}
      />
    </>
  );
}
