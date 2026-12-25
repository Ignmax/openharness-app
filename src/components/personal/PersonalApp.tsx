"use client";

import { MotionConfig } from "motion/react";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GlobalSearchModal } from "@/components/GlobalSearchModal";
import type { Limits } from "@/lib/claude-stream";
import { fmtTokens, pct, type HudStats } from "@/lib/hud";
import { ChangesPanel } from "../code/ChangesPanel";
import { CursorBot } from "../code/CursorBot";
import { applyAppChange, takeAppActions } from "@/lib/app-actions";
import { modeOf } from "@/lib/permission-modes";
import { AwakePill } from "./PhoneSettings";
import { autoNext } from "@/lib/auto-route";
import { AUTO, MAIN_ACCOUNT, parseApiModel, type EngineSettings } from "@/lib/models";
import { SETUP_ID, homeId, inMode, ideaTarget, looseChats, isPersonal, mustStayOnClaude, pickOf, readFacts, startBot, threadConnectors, type Bot } from "@/lib/personal";
import { countOf } from "@/lib/slim";
import type { FileChange } from "@/lib/projects/changes";
import { providerOf } from "@/lib/providers";
import type { IdeaItem, OpenMuseState, RuntimeSettings } from "@/lib/types";
import { DeleteBot, NoBots } from "./BotBin";
import { Setup } from "./Setup";
import type { Opened } from "./SettingsProviders";
import { openPanel, type Entry, type Panel } from "./bot-panel";
import { BotPic, type Waits } from "./BotPic";
import { ChatFace, ChatLog, ChatMenu, Sitters, botsOf, type Act, Dots } from "./Chat";
import { backdropColor } from "@/lib/backdrop";
import { solid } from "../bots/gloss";
import { fromNumbers } from "../bots/shapes";
import { focusComposer } from "./Ask";
import { Backdrop } from "./Backdrop";
import { Composer, contextOf, tone } from "./Composer";
import { Ideas } from "./Ideas";
import dynamic from "next/dynamic";
import { Tasks } from "./Tasks";
import type { PickerProps } from "./ModelPicker";
import { useUiPrefs, type UiPrefs } from "./prefs";
import { PRESETS, type BotPreset } from "@/lib/bot-presets";
import { tr } from "@/lib/i18n";
import { ChatsPage, ProjectForm, ProjectList, ProjectPage } from "./Projects";
import { Rail } from "./Rail";
import { MePic, SettingsLayer, type Section } from "./SettingsLayer";
import { arrowKeys, Dialog, GLASS, Icon, Item, Logo, Menu, ProjectIcon, Meter, Switch, named } from "./ui";
import { shortcut, type Shortcut } from "./shortcuts";
import { usable } from "./picker";
import { UsageList, UsageRing, planLeft } from "./UsageRing";
import { connOf, useProviders } from "./useProviders";

// Loaded when first opened, so the start stays fast.
const Loading = () => (
  <div className="scroll" aria-busy="true" aria-label={tr("Loading")}>
    <div className="page">
      <div className="sk" style={{ width: "45%" }} />
      <div className="sk" style={{ width: "70%" }} />
    </div>
  </div>
);
const Notes = dynamic(() => import("./Notes"), { loading: Loading });
const Memory = dynamic(() => import("./Memory").then((m) => m.Memory), { loading: Loading });
const Canvas = dynamic(() => import("../code/Canvas"), { loading: Loading, ssr: false });
const PreviewPanel = dynamic(() => import("../code/PreviewPanel"), { loading: Loading, ssr: false });

const NAV_STORAGE = "oh-nav";
export type ShellMode = "personal" | "code";
type View = { v: "chat"; id: string } | { v: "chats" } | { v: "projects" } | { v: "project"; id: string } | { v: "ideas" } | { v: "tasks" } | { v: "notes" } | { v: "memory"; only?: string } | { v: "canvas" | "preview"; id: string };
const VIEW_STORAGE = { personal: "oh-view", code: "oh-view-code" };

export interface PersonalAppProps {
  mode: ShellMode;
  onMode: (m: ShellMode) => void;
  state: OpenMuseState;
  memory: string;
  act: Act;
  onCodeFolder: Act;
  runningIds: string[];
  onSend: (threadId: string, text: string) => void;
  onRetry: (threadId: string, answerId: string) => Promise<string | null>; // a failed answer once more; the text is what went wrong
  onStop: (threadId: string) => void;
  onApprove: (id: string, d: "deny" | "allow_once", answers?: Record<string, string>) => void;
  onFavorites: (l: string[]) => void;
  onIdea: (a: Record<string, unknown>) => Promise<string | null>;
  onSettings: (s: Partial<RuntimeSettings>) => Promise<string | null>;
  onLoad: (threadId: string) => void; // fetch the messages of the chat that is opened
  loadFailed: string | null;
  waitingIds: string[]; // messages that are not at the engine yet
  restore: Record<string, { text: string }>; // text of a message that was not sent, back into the box
  onRestored: (threadId: string) => void;
  onRefresh: () => Promise<void>; // after the server made a chat on its own
  activityByThread: Record<string, string>; // what each running bot is doing, when the engine says so
  liveReply: { id: string; text: string } | null; // latest live assistant reply for app-actions (2.8)
  hudStats: Record<string, HudStats>;
  limit: string;
  onLimit: (v: string) => void;
  limits: Record<string, Limits>; // per Claude login
  engineOk: boolean | null;
  freeOn: boolean;
  freeModels: string[];
  onSaveFreeModels: (m: string[]) => Promise<string | null>;
}

const Waiting = (p: { for: Waits }) => <span className={`st ${p.for}`}>{p.for === "question" ? tr("Question") : tr("Needs OK")}</span>;

// Without any bot there is no chat to show, so that is a screen of its own.
export const PersonalApp = (p: PersonalAppProps) => (p.state.bots.length ? <WithBots {...p} /> : <WithoutBots {...p} />);

// Memory (on its own address) and Settings stay within reach.
function WithoutBots(p: PersonalAppProps) {
  const { state, act } = p;
  const [ui, setUi] = useUiPrefs();
  const [settings, setSettings] = useState<Section | null>(null);
  const [memory, setMemory] = useState(false);
  useEffect(() => {
    const read = () => setMemory(location.pathname === "/memory");
    read();
    addEventListener("popstate", read);
    return () => removeEventListener("popstate", read);
  }, []);
  const show = (on: boolean) => {
    if ((location.pathname === "/memory") !== on) history.pushState(null, "", on ? "/memory" : "/");
    setSettings(null);
    setMemory(on);
  };
  const projects = state.projects.filter((x) => !x.code);
  return (
    <div className="oh2 oh2-vars">
      {memory ? (
        <main className="alone">
          <Memory memory={p.memory} bots={[]} projects={projects} paused={!!(state.settings as EngineSettings).memoryPaused} onPause={(memoryPaused) => p.onSettings({ memoryPaused } as Parameters<typeof p.onSettings>[0])} onBack={() => show(false)} onChange={() => void p.onRefresh()} act={act} />
        </main>
      ) : (
        <NoBots bin={state.deletedBots} act={act}>
          <button type="button" className="btn q" onClick={() => show(true)}>
            {tr("Memory")}
          </button>
          <button type="button" className="btn q" onClick={() => setSettings("Profile")}>
            {tr("Settings")}
          </button>
        </NoBots>
      )}
      {settings && (
        <SettingsLayer
          first={settings}
          bin={state.deletedBots}
          onDeleteBot={() => {}}
          onSetup={() => void act({ action: "bot.setup" })}
          me={state.me}
          settings={state.settings}
          onSettings={p.onSettings}
          bots={[]}
          projects={projects}
          onMemory={() => show(true)}
          memory={p.memory}
          act={act}
          ui={ui}
          setUi={setUi}
          engineOk={p.engineOk}
          limits={p.limits}
          threads={state.threads.filter(isPersonal)}
          stats={p.hudStats}
          limit={p.limit}
          freeModels={p.freeOn ? p.freeModels : null}
          onSaveFreeModels={p.onSaveFreeModels}
          onEditBot={() => {}}
          onClose={() => setSettings(null)}
        />
      )}
    </div>
  );
}

function WithBots(p: PersonalAppProps) {
  const { state, act, onCodeFolder, runningIds } = p;
  const { bots, projects, me } = state;
  const [ui, setUi] = useUiPrefs();
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const [appNotice, setAppNotice] = useState<{ text: string; undo: UiPrefs } | null>(null);
  const appliedReplyRef = useRef<string | null>(null);
  const warmedRef = useRef<Record<string, number>>({});
  const incognitoRef = useRef<string | null>(null);
  const privBusyRef = useRef(false);
  const [priv, setPriv] = useState(false); // the switch on a new chat
  const [solo, setSolo] = useState<string | null>(null); // the one chat of a separate window (/?chat=<id>)
  useEffect(() => setSolo(new URLSearchParams(location.search).get("chat")), []);
  const inCode = false;
  const [views, setViews] = useState<Record<ShellMode, View>>({ personal: { v: "chat", id: homeId(bots[0].id) }, code: { v: "projects" } });
  const view: View = solo ? { v: "chat", id: solo } : views.personal; // each mode keeps its own place
  const setView = (v: View, mode: ShellMode = p.mode) => {
    if (v.v !== "memory" && location.pathname === "/memory") history.pushState(null, "", "/");
    setViews((s) => ({ ...s, [mode]: v }));
  };
  const before = useRef<View | null>(null); // where the owner was when he opened Memory (/memory)
  const pushed = useRef(false);
  const [rail, setRail] = useState<Panel>(null); // which menu of which bot is open
  const toRail = (entry: Entry, bot: string | undefined) => bot && setRail((r) => openPanel(r, entry, bot));
  const [changesOpen, setChangesOpen] = useState(false); // Changes diff panel in Code mode (7.5)
  const [changesByThread, setChangesByThread] = useState<Record<string, { files: FileChange[]; more: number }>>({});
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState("");
  const [settings, setSettings] = useState<Section | null>(null);
  const [first, setFirst] = useState<{ provider?: Opened; connector?: string }>({}); // the page Settings opens on
  const [setupErr, setSetupErr] = useState("");
  const [dropBot, setDropBot] = useState<Bot | null>(null); // asked before it is deleted
  const [navOpen, setNavOpen] = useState(false);
  const [navHidden, setNavHidden] = useState(false); // ⌘B on a wide window
  useEffect(() => setNavHidden(localStorage.getItem(NAV_STORAGE) === "hidden"), []);
  const navOpenRef = useRef(false);
  navOpenRef.current = navOpen;
  const [form, setForm] = useState<"project" | "group" | null>(null);
  const [fresh, setFresh] = useState<Partial<BotPreset> | null>(null); // a new bot that is not made yet
  const [asking, setAsking] = useState<IdeaItem | null>(null); // an idea that still needs a project
  const [search, setSearch] = useState(false);
  const [draftModel, setDraftModel] = useState<{ pick?: PickerProps["pick"]; mode: PickerProps["mode"] }>({ mode: "bypass" }); // for the next chat in a project
  const [draftBot, setDraftBot] = useState<string | null>(null);
  const loaded = useRef(false);
  const keysRef = useRef({} as Record<Shortcut, () => void>); // the newest functions, for the one key listener
  const [vault, setVault] = useState(false); // Notes is only offered when the vault is there
  const [start, setStart] = useState<{ id: string; text: string } | null>(null); // a suggestion on its way to the chat bar
  const [seed, setSeed] = useState<{ id: string; text: string } | null>(null); // preview comments on their way to the composer
  useEffect(() => {
    fetch("/api/notes?exists").then((r) => r.json()).then((r) => setVault(r.exists === true), () => {});
  }, []);
  const navBtn = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    for (const mode of ["personal", "code"] as const) {
      try {
        const v = JSON.parse(localStorage.getItem(VIEW_STORAGE[mode]) || "null");
        if (["chat", "chats", "projects", "project", "ideas", "tasks", "notes", "canvas", "preview"].includes(v?.v)) location.pathname === "/memory" ? mode === "personal" && (before.current = v) : setView(v, mode);
      } catch {}
    }
    if (location.pathname === "/memory") setView({ v: "memory" });
  }, []);
  useEffect(() => {
    if (!loaded.current) return void (loaded.current = true); // not the default view of the first render
    try {
      for (const mode of ["personal", "code"] as const) views[mode].v !== "memory" && localStorage.setItem(VIEW_STORAGE[mode], JSON.stringify(views[mode])); // Memory has its own address
    } catch {}
  }, [views]);
  useEffect(() => {
    if (navOpen) asideRef.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [navOpen]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && navOpenRef.current && !e.defaultPrevented && !document.querySelector("dialog[open],.pop.open")) {
        e.preventDefault();
        setNavOpen(false);
        navBtn.current?.focus({ preventScroll: true });
      }
      if (document.querySelector("dialog[open]")) return; // Settings itself listens for its own ⌘U
      const does = shortcut(e);
      if (does) return void (e.preventDefault(), e.repeat || document.querySelector("[role=dialog]") || keysRef.current[does]()); // not behind the search window
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key === "k") (e.preventDefault(), setSearch((s) => !s));
      if (e.key === ",") (e.preventDefault(), setFirst({}), setSettings("Appearance"));
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const toggleNav = () => {
    if (solo) return;
    if (matchMedia("(max-width: 760px)").matches) return setNavOpen((o) => !o);
    setNavHidden(!navHidden);
    try {
      localStorage.setItem(NAV_STORAGE, navHidden ? "" : "hidden");
    } catch {}
    // Open: straight to the active chat, so the arrow keys and Enter switch chats. Closed: the focus must not get lost.
    const had = asideRef.current?.contains(document.activeElement);
    requestAnimationFrame(() => {
      const nav = asideRef.current;
      if (navHidden) (nav?.querySelector<HTMLElement>("[aria-current]") ?? nav?.querySelector<HTMLElement>("button"))?.focus();
      else if (had) navBtn.current?.focus();
    });
  };
  const wipeIncognito = (id: string | null, keepalive = false) => {
    if (!id) return;
    if (incognitoRef.current === id) incognitoRef.current = null;
    if (runningIds.includes(id)) p.onStop(id);
    if (keepalive) {
      fetch("/api/personal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "chat.delete", id }), keepalive: true }).catch(() => {});
    } else {
      void act({ action: "chat.delete", id });
    }
  };

  const go = (v: View) => {
    if (incognitoRef.current && (v.v !== "chat" || v.id !== incognitoRef.current)) wipeIncognito(incognitoRef.current);
    setView(v);
    setNavOpen(false);
    if (v.v !== "chat") setRail(null);
    else {
      const t = state.threads.find((x) => x.id === v.id);
      setRail((r) => (r && t?.bots?.length ? (t.bots.includes(r.bot) ? r : { ...r, bot: t.bots[0] }) : r));
    }
  };
  const openSettings = (s: Section, page: typeof first = {}) => {
    setNavOpen(false);
    setFirst(page);
    setSettings(s);
  };
  // Memory has its own address, so the back of the window works too. Leaving it lands where the owner was.
  const openMemory = (only = "") => {
    setSettings(null);
    if (view.v !== "memory") before.current = view;
    if (location.pathname !== "/memory") {
      history.pushState(null, "", "/memory");
      pushed.current = true;
    }
    go({ v: "memory", only });
  };
  const leaveMemory = () => (pushed.current ? history.back() : go(before.current ?? { v: "chat", id: homeId(bots[0].id) }));
  const popRef = useRef(() => {});
  popRef.current = () => {
    pushed.current = false;
    if (location.pathname === "/memory") {
      if (view.v !== "memory") before.current = view;
      go({ v: "memory" });
    } else if (view.v === "memory") go(before.current ?? { v: "chat", id: homeId(bots[0].id) });
  };
  useEffect(() => {
    const pop = () => popRef.current();
    addEventListener("popstate", pop);
    return () => removeEventListener("popstate", pop);
  }, []);
  const home = () => go({ v: "chat", id: homeId(bots[0].id) });

  const everything = state.threads.filter(isPersonal);
  const threads = inMode(state.threads, projects, inCode);
  const shown = projects.filter((x) => !!x.code === inCode);
  const inProjectView = view.v === "project" || view.v === "canvas" || view.v === "preview";
  const project = view.v === "project" || view.v === "canvas" || view.v === "preview" ? shown.find((x) => x.id === view.id) : undefined;
  // A chat or project that is gone falls back to the first bot, in Code to the list of projects.
  const gone = view.v === "chat" ? !threads.some((t) => t.id === view.id) : inProjectView && !project;
  const at: View = !gone ? view : inCode ? { v: "projects" } : { v: "chat", id: homeId(bots[0].id) };
  const thread = at.v === "chat" ? threads.find((t) => t.id === at.id) : undefined;
  const here = project?.id ?? thread?.projectId;
  const running = !!thread && runningIds.includes(thread.id);
  const activity = thread ? p.activityByThread[thread.id] ?? "" : "";
  const firstAsk = thread ? state.pendingApprovals.find((a) => a.threadId === thread.id && a.status === "pending") : undefined;
  const question = firstAsk?.questions && firstAsk; // one at a time: a card that came first goes first
  const waits: Record<string, Waits> = {}; // per chat and per project: what the oldest open request needs
  for (const a of state.pendingApprovals) {
    if (a.status !== "pending" || !a.threadId) continue;
    const w = a.questions ? "question" : "access";
    waits[a.threadId] ??= w;
    const of = everything.find((t) => t.id === a.threadId)?.projectId;
    if (of) waits[of] ??= w;
  }
  const asks = !!firstAsk;
  const mine = thread ? botsOf(thread, bots) : [];
  const railBot = !inCode && rail && thread ? (mine.find((b) => b.id === rail.bot) ?? null) : null;
  const inProject = thread?.projectId ? projects.find((x) => x.id === thread.projectId) : undefined;
  const changesEntry = thread ? changesByThread[thread.id] : undefined;

  const changesReqRef = useRef(0);
  const refreshChanges = (threadId: string | undefined) => {
    if (!threadId) return;
    const seq = ++changesReqRef.current;
    setChangesLoading(true);
    setChangesError("");
    fetch(`/api/projects?thread=${encodeURIComponent(threadId)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (seq !== changesReqRef.current) return;
        if (!r.ok) {
          setChangesError(d.error || tr("Could not read changes."));
          return;
        }
        setChangesByThread((prev) => ({ ...prev, [threadId]: { files: Array.isArray(d.files) ? d.files : [], more: Number(d.more) || 0 } }));
      })
      .catch(() => seq === changesReqRef.current && setChangesError(tr("Could not read changes.")))
      .finally(() => seq === changesReqRef.current && setChangesLoading(false));
  };
  useEffect(() => {
    if (inCode && thread?.id && inProject?.folder) refreshChanges(thread.id);
  }, [inCode, thread?.id, inProject?.folder]);
  const prevRunningRef = useRef(false);
  useEffect(() => {
    if (inCode && prevRunningRef.current && !running && thread?.id && inProject?.folder) refreshChanges(thread.id);
    prevRunningRef.current = running;
  }, [inCode, running, thread?.id, inProject?.folder]);

  // Apply AI-requested appearance changes only on live assistant replies, with Undo (checklist 2.8).
  useEffect(() => {
    if (!p.liveReply || p.liveReply.id === appliedReplyRef.current) return;
    appliedReplyRef.current = p.liveReply.id;
    const { change } = takeAppActions(p.liveReply.text);
    const r = applyAppChange(uiRef.current, change);
    if (!r) return;
    setUi(r.prefs);
    setAppNotice({ text: r.notice, undo: r.undo });
  }, [p.liveReply, setUi]);

  // Only the open chat has its messages here; also when the server has newer ones.
  useEffect(() => {
    if (thread?.count !== undefined) p.onLoad(thread.id);
  }, [thread?.id, thread?.count, thread?.rev, running]);

  // Delete an open private chat if the tab or window closes (checklist 4.6).
  useEffect(() => {
    incognitoRef.current = thread?.incognito ? thread.id : null;
  }, [thread?.id, thread?.incognito]);
  useEffect(() => {
    const onHide = () => wipeIncognito(incognitoRef.current, true);
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  // Pre-warm claude when a chat opens, typing starts, or model/effort/connectors change (checklist 9.7).
  const warmChat = (id: string | undefined, force = false) => {
    if (!id || runningIds.includes(id)) return;
    const t = threads.find((x) => x.id === id);
    if (!t || t.incognito) return;
    const m = pickOf(t, bots).model;
    if (parseApiModel(m) || m.startsWith("free:")) return;
    const now = Date.now();
    if (!force && now - (warmedRef.current[id] ?? 0) < 120_000) return;
    warmedRef.current[id] = now;
    fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ warm: true, threadId: id, autocompact: p.limit === "auto" ? undefined : p.limit }),
    }).catch(() => {});
  };
  const threadConnectorsKey = mine.map((b) => b.connectors.join(",")).join("|");
  const prevWarmKeyRef = useRef("");
  useEffect(() => {
    if (!thread?.id) return;
    const key = `${thread.id}|${thread.pick?.model ?? "auto"}|${thread.pick?.effort ?? "auto"}|${thread.pick?.account ?? ""}|${p.limit}|${threadConnectorsKey}`;
    const sameThread = prevWarmKeyRef.current.startsWith(`${thread.id}|`);
    const changed = prevWarmKeyRef.current !== "" && prevWarmKeyRef.current !== key;
    prevWarmKeyRef.current = key;
    warmChat(thread.id, sameThread && changed);
  }, [thread?.id, thread?.pick?.model, thread?.pick?.effort, thread?.pick?.account, p.limit, threadConnectorsKey]);

  // What was chosen for a next chat belongs to the page it was chosen on.
  useEffect(() => {
    setDraftBot(null);
    setPriv(false);
    setDraftModel({ mode: "bypass" });
  }, [at.v, project?.id]);
  const draft = startBot(bots, project, draftBot);
  const startIn = async (projectId: string | undefined, text: string) => {
    const line = text.split("\n")[0].trim();
    const incognito = priv && !projectId;
    const title = incognito ? tr("Private chat") : line.length > 48 ? `${line.slice(0, 47)}…` : line;
    const { id, error } = await act({ action: "chat.create", bots: [startBot(bots, projects.find((x) => x.id === projectId), draftBot).id], projectId, ...draftModel, incognito, title });
    if (error || !id) return error ?? tr("Could not start the chat.");
    go({ v: "chat", id });
    p.onSend(id, text);
    return null;
  };
  const rerunTask = async (taskId: string) => {
    await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "run", id: taskId }) }).catch(() => {});
    await p.onRefresh();
  };
  const loose = looseChats(threads);
  const favorites = { favorites: state.settings.favoriteModels, onFavorites: p.onFavorites };
  const bar = { limit: p.limit, onLimit: p.onLimit, onStop: () => thread && p.onStop(thread.id) };
  // What this chat really uses, in the same order as choose() in run-plan.ts.
  const stay = !!thread && (inCode || mustStayOnClaude(thread, bots));
  const free = stay ? [] : p.freeModels;
  const picked = pickOf(thread, bots);
  const nowPick = usable(picked.model, null, free, stay) ? picked : AUTO;
  const savePick = async (pick: PickerProps["pick"]) => (await act({ action: "chat.save", id: thread!.id, pick })).error ?? null;
  // The login this chat uses: its own choice, else the default one.
  const logins = connOf(useProviders(), "claude");
  const planOf = (account?: string) => p.limits[account ?? logins?.defaultAccount ?? MAIN_ACCOUNT] ?? null;
  const { five, week } = planLeft(planOf(thread ? picked.account : (draftModel.pick ?? draft.pick)?.account));
  const model = thread ? (thread.pick ?? mine[0]?.pick)?.model : (draftModel.pick ?? draft.pick)?.model;
  const provider = parseApiModel(model)?.providerId ?? providerOf(model);
  const usageLabel = five === null && week === null ? tr("Usage") : tr("Usage left: {list}", { list: [week !== null && tr("weekly {n}", { n: pct(week) }), five !== null && tr("5-hour {n}", { n: pct(five) })].filter(Boolean).join(", ") });
  const ringLabel = provider === "claude" ? `Claude. ${usageLabel}` : tr("Usage");

  // Which model Auto takes for this text. The rules read the message, so before you type nobody knows.
  const nextFor = (connectors: string[], prev?: Parameters<typeof autoNext>[0]["prev"]) => (text: string) => autoNext({ text, connectors, prev, limits: planOf(prev ? picked.account : undefined), autoSwitch: state.settings.autoSwitch }, Date.now());
  const starter = (placeholder: string, projectId?: string) => (
    <Composer
      {...bar}
      placeholder={placeholder}
      draft={priv && !projectId ? undefined : `new:${projectId ?? ""}`}
      running={false}
      onSend={(t) => startIn(projectId, t)}
      seed={seed && seed.id === projectId ? seed : undefined}
      onSeeded={() => setSeed(null)}
      model={{ ...favorites, ...draftModel, auto: nextFor(draft.connectors), pick: draftModel.pick ?? draft.pick ?? AUTO, freeModels: [], claudeOnly: !!projectId || draft.connectors.length > 0, onPick: (pick) => setDraftModel((d) => ({ ...d, pick })), onMode: (mode) => setDraftModel((d) => ({ ...d, mode })) }}
      lead={
        <>
        <Menu className="chip" label={tr("Bot: {name}", { name: draft.name })} face={<><BotPic bot={draft} size={22} /><b>{draft.name}</b><Icon n="down" size={14} /></>}>
          {(close) => bots.map((b) => (
            <Item key={b.id} pre={<BotPic bot={b} size={26} />} on={b.id === draft.id} onClick={() => (setDraftBot(b.id), close())}>
              {b.name}
            </Item>
          ))}
        </Menu>
        {!projectId && (
          <span className="chip">
            {tr("Private")}
            <Switch on={priv} label={tr("Private chat")} onChange={setPriv} />
          </span>
        )}
        </>
      }
    />
  );
  const ctx = contextOf(thread ? p.hudStats[thread.id] : undefined, p.limit);

  const newBot = async (preset: Partial<BotPreset>) => {
    const { id, error } = await act({ action: "bot.create", ...preset });
    if (id) {
      setView({ v: "chat", id });
      setNavOpen(false);
      setRail(openPanel(null, "new-bot", id.slice("bot-".length)));
    }
    return error ?? null;
  };
  const openSetup = async () => {
    const { id, error } = await act({ action: "bot.setup" });
    if (!id) return setSetupErr(error ?? tr("Saving failed."));
    go({ v: "chat", id });
    // With messages the chat opens at its end; the checks are at the top.
    setTimeout(() => document.querySelector(".oh2 .setup")?.scrollIntoView({ block: "start" }), 80);
  };
  const ideaText = (i: IdeaItem) => `${i.title}\n\n${i.description}`;
  const newChat = () => {
    go({ v: "chats" });
    setTimeout(() => document.querySelector<HTMLTextAreaElement>(".oh2 .chats textarea")?.focus());
  };
  keysRef.current = {
    chat: newChat,
    nav: toggleNav,
    rail: () => toRail("shortcut", rail?.kind === "brain" ? rail.bot : mine[0]?.id),
    usage: () => openSettings("Usage"),
  };
  const newPrivateChat = async () => {
    const { id } = await act({ action: "chat.create", bots: [thread?.bots?.[0] ?? bots[0].id], incognito: true, title: tr("Private chat") });
    if (id) go({ v: "chat", id });
  };
  const showPrivateToggle = !!thread && !inProject && !running && countOf(thread) === 0 && thread.messages.length === 0;
  // A new chat is ready to type in. Not on touch: there it would pull up the keyboard.
  const freshChat = showPrivateToggle ? thread.id : null;
  useEffect(() => {
    if (freshChat && matchMedia("(hover:hover)").matches && !document.querySelector("dialog[open]")) focusComposer();
  }, [freshChat]);
  const botLook = mine[0] && (mine[0].look ?? fromNumbers(mine[0].shape, mine[0].color));
  const tint = thread && !inCode ? backdropColor(ui.bg, botLook && solid(botLook.color)) : null;
  const facts = solo || !thread || inCode || thread.incognito || inProject?.useAccountMemory === false ? null : readFacts(p.memory).length;
  const togglePrivateChat = async () => {
    if (privBusyRef.current || !thread || inProject || running || countOf(thread) > 0 || thread.messages.length > 0) return;
    if (!thread.incognito) {
      privBusyRef.current = true;
      try {
        const targetBots = thread.bots?.length ? thread.bots : [bots[0].id];
        const { id } = await act({ action: "chat.create", bots: targetBots, incognito: true, title: tr("Private chat") });
        if (id) go({ v: "chat", id });
      } finally {
        privBusyRef.current = false;
      }
    } else {
      wipeIncognito(thread.id);
      go({ v: "chat", id: homeId(thread.bots?.[0] ?? bots[0].id) });
    }
  };

  const showChanges = inCode && changesOpen && !!thread;
  const showRail = !!railBot || showChanges;
  const say = question ? tr("Has a question") : asks ? tr("Needs your OK") : "";
  const row = (t: (typeof threads)[number], size: number) => (
    <button key={t.id} type="button" className="row" aria-current={thread?.id === t.id || undefined} onClick={() => go({ v: "chat", id: t.id })}>
      <ChatFace thread={t} bots={bots} size={size} working={runningIds.includes(t.id)} waits={waits[t.id]} />
      <span className="t">{named(t.title)}</span>
      {waits[t.id] ? <Waiting for={waits[t.id]} /> : runningIds.includes(t.id) && <span className="st">{tr("Working")}</span>}
    </button>
  );
  // The sidebar never shows half a row: older chats make room first (they are under All chats), and what is left scrolls per row.
  const navRef = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(5);
  const loosePast = loose.length;
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const fit = () => {
      nav.style.maxHeight = "";
      const rows = [...nav.children] as HTMLElement[];
      const top = nav.getBoundingClientRect().top - nav.scrollTop;
      const bottom = (el: HTMLElement) => el.getBoundingClientRect().bottom - top;
      const h = rows.at(-1)!.offsetHeight || 32;
      const free = nav.clientHeight - bottom(rows.at(-1)!);
      if (!nav.clientHeight) return;
      if (free < 0 && room > 1) return setRoom(Math.max(1, room + Math.floor(free / h)));
      if (free >= h && room < Math.min(5, loosePast)) return setRoom(room + 1);
      nav.toggleAttribute("data-more", free < 0);
      if (free < 0) nav.style.maxHeight = `${bottom(rows.filter((r) => bottom(r) <= nav.clientHeight).at(-1) ?? nav)}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(asideRef.current!);
    const rows = new MutationObserver(fit); // a bot, a pinned project or a waiting chat came or went
    rows.observe(nav, { childList: true });
    return () => (watch.disconnect(), rows.disconnect());
  }, [room, loosePast]);
  useEffect(() => void navRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }), [thread?.id, at.v, here]);
  const ideasRow = (
    <button type="button" className="row" aria-current={at.v === "ideas" || undefined} onClick={() => go({ v: "ideas" })}>
      <span className="pi" style={{ "--c": "var(--muted)" } as React.CSSProperties}>
        <Icon n="spark" />
      </span>
      <span className="t">{tr("Ideas")}</span>
    </button>
  );

  return (
    <MotionConfig reducedMotion={ui.motion ? "user" : "always"}>
      <div className={`oh2 oh2-vars${inCode ? " incode" : ""}${solo ? " solo" : ""}${navOpen ? " nav-open" : ""}${navHidden && !solo ? " no-nav" : ""}`}>
        <div className={`app${showRail ? " r" : ""}`} data-tauri-drag-region>
          <aside ref={asideRef} aria-label={tr("Sidebar")} data-tauri-drag-region onKeyDown={arrowKeys}>
            <button type="button" className="row find-row" aria-haspopup="dialog" onClick={() => (setNavOpen(false), setSearch(true))}>
              <span className="pi" style={{ "--c": "var(--muted)" } as React.CSSProperties}>
                <Icon n="find" />
              </span>
              <span className="t">{tr("Search")}</span>
            </button>
            {inCode ? (
              <nav aria-label={tr("Code")}>
                {ideasRow}
                <div className="head2">
                  <span className="lab">{tr("Projects")}</span>
                  <button type="button" className="ic s" aria-label={tr("New project")} onClick={() => setForm("project")}>
                    <Icon n="plus" size={16} />
                  </button>
                </div>
                {shown.filter((x) => !x.archived).map((x) => (
                  <React.Fragment key={x.id}>
                    <button type="button" className="row" aria-current={project?.id === x.id || undefined} onClick={() => go({ v: "project", id: x.id })}>
                      <ProjectIcon p={x} />
                      <span className="t">{x.name}</span>
                      {waits[x.id] && <Waiting for={waits[x.id]} />}
                    </button>
                    <div className="sessions">
                      {threads.filter((t) => t.projectId === x.id).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).filter((t, i) => i < 5 || t.id === thread?.id || waits[t.id] || runningIds.includes(t.id)).map((t) => row(t, 22))}
                    </div>
                  </React.Fragment>
                ))}
                <button type="button" className="row" aria-current={at.v === "projects" || undefined} onClick={() => go({ v: "projects" })}>
                  <span className="pi" style={{ "--c": "var(--muted)" } as React.CSSProperties}>
                    <Icon n="all" />
                  </span>
                  <span className="t">{tr("All projects")}</span>
                </button>
              </nav>
            ) : (
            <nav aria-label={tr("Main")} ref={navRef}>
              {ideasRow}
              <button type="button" className="row" aria-current={at.v === "tasks" || undefined} onClick={() => go({ v: "tasks" })}>
                <span className="pi" style={{ "--c": "var(--muted)" } as React.CSSProperties}>
                  <Icon n="ok" />
                </span>
                <span className="t">{tr("Tasks")}</span>
              </button>
              {vault && (
                <button type="button" className="row" aria-current={at.v === "notes" || undefined} onClick={() => go({ v: "notes" })}>
                  <span className="pi" style={{ "--c": "var(--muted)" } as React.CSSProperties}>
                    <Icon n="file" />
                  </span>
                  <span className="t">{tr("Notes")}</span>
                </button>
              )}
              <div className="head2">
                <span className="lab">{tr("Bots")}</span>
                <Menu className="ic s" label={tr("New bot or group")} face={<Icon n="plus" size={16} />}>
                  {(close) => (
                    <>
                      <Item icon="bot" onClick={() => (close(), setFresh({}))}>
                        {tr("New bot")}
                      </Item>
                      {PRESETS.map((x) => (
                        <Item key={x.name} pre={<BotPic bot={x} size={22} />} onClick={() => (close(), setFresh({ ...x, name: tr(x.name) }))}>
                          {tr(x.name)}
                        </Item>
                      ))}
                      <hr />
                      <Item icon="spark" onClick={() => (close(), void openSetup())}>
                        {tr("Help with setup")}
                      </Item>
                      <Item icon="user" disabled={bots.length < 2} onClick={() => (setForm("group"), close())}>
                        {tr("New group")}
                      </Item>
                      <Item icon="shield" onClick={() => (close(), void newPrivateChat())}>
                        {tr("Private chat")}
                      </Item>
                    </>
                  )}
                </Menu>
              </div>
              {threads.filter((t) => t.home).map((t) => row(t, 28))}
              <div className="head2">
                <span className="lab">{tr("Chats")}</span>
                <button type="button" className="ic s" aria-label={tr("New chat")} onClick={newChat}>
                  <Icon n="plus" size={16} />
                </button>
              </div>
              {loose.filter((t, i) => i < room || t.id === thread?.id || waits[t.id] || runningIds.includes(t.id)).map((t) => row(t, 28))}
              <button type="button" className="row" aria-current={at.v === "chats" || undefined} onClick={() => go({ v: "chats" })}>
                <span className="pi" style={{ "--c": "var(--muted)" } as React.CSSProperties}>
                  <Icon n="chat" />
                </span>
                <span className="t">{tr("All chats")}</span>
              </button>
              <div className="head2">
                <span className="lab">{tr("Projects")}</span>
                <button type="button" className="ic s" aria-label={tr("New project")} onClick={() => setForm("project")}>
                  <Icon n="plus" size={16} />
                </button>
              </div>
              {shown.filter((x) => !x.archived && (x.pinned || x.id === here || waits[x.id])).map((x) => (
                <button key={x.id} type="button" className="row" aria-current={here === x.id || undefined} onClick={() => go({ v: "project", id: x.id })}>
                  <ProjectIcon p={x} />
                  <span className="t">{x.name}</span>
                  {waits[x.id] && <Waiting for={waits[x.id]} />}
                </button>
              ))}
              <button type="button" className="row" aria-current={at.v === "projects" || undefined} onClick={() => go({ v: "projects" })}>
                <span className="pi" style={{ "--c": "var(--muted)" } as React.CSSProperties}>
                  <Icon n="all" />
                </span>
                <span className="t">{tr("All projects")}</span>
              </button>
            </nav>
            )}
            <div className="foot">
              <button type="button" className="me-btn" aria-label={tr("Settings")} onClick={() => openSettings("Profile")}>
                <MePic me={me} />
                <span className="t">{me.name || tr("Settings")}</span>
              </button>
              <Menu
                className="ic"
                width={300}
                label={ringLabel}
                face={<UsageRing week={week} five={five} size={36} provider={provider} />}
              >
                {(close) => (
                  <div className="use">
                    {ctx.used !== null && thread && (
                      <div className="ub">
                        <ChatFace thread={thread} bots={bots} size={28} />
                        <Meter label={tr("Context")} value={tr("{n} of {total}", { n: fmtTokens(p.hudStats[thread.id].contextTokens!), total: fmtTokens(ctx.size!) })} part={ctx.used / 100} color={tone(ctx.used)} />
                      </div>
                    )}
                    <UsageList limits={p.limits} />
                    <div className="ub-f">
                      <button type="button" className="btn q" onClick={() => (close(), openSettings("Usage"))}>
                        {tr("Usage")}
                      </button>
                      <button type="button" className="btn q" onClick={() => (close(), openSettings("Providers"))}>
                        {tr("Providers")}
                      </button>
                    </div>
                  </div>
                )}
              </Menu>
            </div>
          </aside>

          <main onPointerDownCapture={() => navOpen && setNavOpen(false)}>
            <div className="drag" data-tauri-drag-region />
            {thread && tint && <Backdrop color={tint} sent={thread.messages.length ? thread.messages.filter((m) => m.role === "user").length : countOf(thread)} still={!ui.bgMotion || !ui.motion} />}
            <header>
              <button ref={navBtn} type="button" className="menu-btn ic" style={GLASS} aria-label={tr("Open sidebar")} aria-expanded={navOpen} onClick={toggleNav}>
                <Icon n="menu" size={20} />
              </button>
              {thread && (
                <>
                  {inProject && (
                    <button type="button" className="pill sm" style={GLASS} aria-label={tr("Back to {name}", { name: inProject.name })} onClick={() => go({ v: "project", id: inProject.id })}>
                      <Icon n="back" size={14} />
                      <ProjectIcon p={inProject} size={28} />
                    </button>
                  )}
                  {inCode ? (
                    <>
                      <span className="pill" style={GLASS}>
                        <span className="t">{named(thread.title)}</span>
                      </span>
                      <button
                        type="button"
                        className="pill sm"
                        style={GLASS}
                        aria-label={tr("Changes in {name}", { name: inProject?.name ?? named(thread.title) })}
                        aria-expanded={showChanges}
                        onClick={() => {
                          const next = !changesOpen;
                          setChangesOpen(next);
                          if (next && inProject?.folder) refreshChanges(thread.id);
                        }}
                      >
                        <Icon n="panel" size={15} />
                        <span>{tr("Changes")}</span>
                        {(changesEntry?.files.length ?? 0) > 0 && <span className="cd-badge num">{changesEntry!.files.length}</span>}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="pill" style={GLASS} aria-label={tr("Look and apps of {name}", { name: mine[0]?.name ?? named(thread.title) })} aria-expanded={!!railBot && rail?.kind === "looks"} onClick={() => toRail("pill", rail?.kind === "looks" ? rail.bot : mine[0]?.id)}>
                      <ChatFace thread={thread} bots={bots} size={28} />
                      <span className="t">{named(thread.title)}</span>
                      {thread.incognito && !showPrivateToggle && (
                        <span className="priv-mark" title={tr("Private chat")} aria-label={tr("Private chat")}>
                          <Icon n="shield" size={14} />
                        </span>
                      )}
                      {mine.length === 1 && mine[0].connectors.length > 0 && (
                        <span className="cons">
                          {mine[0].connectors.slice(0, 4).map((c) => (
                            <Logo key={c} id={c} />
                          ))}
                        </span>
                      )}
                    </button>
                  )}
                  <ChatMenu
                    key={thread.id}
                    thread={thread}
                    projects={shown}
                    isCode={inCode}
                    act={act}
                    running={running}
                    onDeleteBot={mine[0] && (() => setDropBot(mine[0]))}
                    onGone={() => (inProject ? go({ v: "project", id: inProject.id }) : inCode ? go({ v: "projects" }) : home())}
                    label={tr("{name}, chat options", { name: named(thread.title) })}
                    className="pill dots"
                    style={GLASS}
                    face={<Dots />}
                  />
                  <div className="hd-r">
                  <AwakePill style={GLASS} />
                  {facts !== null && (
                    <button type="button" className="pill sm" style={GLASS} aria-label={tr("Memory, {n} remembered", { n: facts })} title={tr("Memory")} onClick={() => openMemory(mine.length === 1 ? `bot:${mine[0].id}` : "")}>
                      <Icon n="read" size={15} />
                      <span className="num">{facts}</span>
                    </button>
                  )}
                  {showPrivateToggle && (
                    <button
                      type="button"
                      className="pill sm priv-btn"
                      style={GLASS}
                      aria-pressed={!!thread.incognito}
                      aria-label={thread.incognito ? tr("Turn off private chat") : tr("Start private chat")}
                      onClick={() => void togglePrivateChat()}
                    >
                      <Icon n="shield" size={15} />
                      <span>{thread.incognito ? tr("Private on") : tr("Private")}</span>
                    </button>
                  )}
                  </div>
                </>
              )}
            </header>
            {thread && (
              <>
                <ChatLog
                  top={thread.id === homeId(SETUP_ID) ? <Setup bots={bots} onProvider={(provider) => openSettings("Providers", { provider })} onConnector={(connector) => openSettings("Connectors", { connector })} onNewBot={() => setFresh({})} /> : undefined}
                  name={me.call || me.name}
                  onStarter={(text) => setStart({ id: thread.id, text })}
                  thread={thread}
                  bots={inCode ? [] : mine}
                  approvals={state.pendingApprovals}
                  onApprove={p.onApprove}
                  onRerunTask={rerunTask}
                  pick={nowPick}
                  onPick={savePick}
                  onAgain={(id) => p.onRetry(thread.id, id)}
                  onProviders={() => openSettings("Providers")}
                  running={running}
                  waiting={p.waitingIds}
                  loadFailed={p.loadFailed === thread.id}
                  onRetry={() => p.onLoad(thread.id)}
                  onBot={(id, from) => toRail(from, id)}
                />
                <div className="f">
                  {inCode ? (
                    <CursorBot key={`bot-${thread.id}`} working={running && !asks} say={say || (running ? activity || tr("Working") : inProject && !inProject.folder ? tr("No folder linked") : "")} />
                  ) : (
                    countOf(thread) > 0 && <Sitters key={`sit-${thread.id}`} chat={thread.id} bots={mine} running={running} doing={activity} asks={say} open={rail?.kind === "brain" ? rail.bot : null} onOpen={(id) => toRail("sitter", id)} />
                  )}
                  <Composer
                    key={thread.id}
                    draft={thread.incognito ? undefined : thread.id}
                    {...bar}
                    placeholder={inCode ? tr("Ask Orchestrator in {name}", { name: inProject?.name ?? "Code" }) : tr("Message {name}", { name: thread.home ? named(thread.title) : mine.map((b) => b.name).reduce((a, b) => (a ? tr("{a} and {b}", { a, b }) : b), "") })}
                    running={running}
                    onType={() => warmChat(thread.id)}
                    onSend={(t) => p.onSend(thread.id, t)}
                    seed={p.restore[thread.id] ?? (start?.id === thread.id ? start : undefined)}
                    onSeeded={() => (p.restore[thread.id] ? p.onRestored(thread.id) : setStart(null))}
                    stats={p.hudStats[thread.id]}
                    model={{
                      ...favorites,
                      pick: picked,
                      mode: modeOf(thread),
                      freeModels: free,
                      claudeOnly: stay,
                      auto: nextFor(threadConnectors(thread, bots), thread.claudeSessionId ? thread.route : undefined),
                      onPick: savePick,
                      standard: mine.length === 1 ? { of: mine[0].name, save: (pick) => act({ action: "bot.save", id: mine[0].id, pick }) } : undefined,
                      onMode: (mode) => act({ action: "chat.save", id: thread.id, mode }),
                    }}
                    onFresh={() => act({ action: "chat.fresh", id: thread.id })}
                    ask={question && { id: question.id, questions: question.questions!, onAnswer: (answers) => p.onApprove(question.id, answers ? "allow_once" : "deny", answers ?? undefined) }}
                  />
                </div>
              </>
            )}
            {at.v === "tasks" && !inCode && <Tasks bots={bots} onChat={(id) => void p.onRefresh().then(() => go({ v: "chat", id }))} />}
            {at.v === "ideas" && (
              <Ideas
                ideas={state.ideas}
                projects={shown.filter((x) => !x.archived)}
                onChange={p.onIdea}
                onStart={async (i) => {
                  const to = ideaTarget(i, shown, inCode);
                  if (to !== "ask") return startIn(to, ideaText(i));
                  setAsking(i);
                  return null;
                }}
              />
            )}
            {at.v === "projects" && <ProjectList projects={shown} act={act} onOpen={(id) => go({ v: "project", id })} onNew={() => setForm("project")} />}
            {at.v === "chats" && !inCode && <ChatsPage bots={bots} threads={threads} projects={shown} runningIds={runningIds} act={act} onChat={(id) => go({ v: "chat", id })} composer={starter(tr("Message {name}", { name: draft.name }))} />}
            {at.v === "notes" && !inCode && <Notes />}
            {at.v === "memory" && <Memory memory={p.memory} bots={bots} projects={shown} first={at.only} paused={!!(state.settings as EngineSettings).memoryPaused} onPause={(memoryPaused) => p.onSettings({ memoryPaused } as Parameters<typeof p.onSettings>[0])} onBack={leaveMemory} onChange={() => void p.onRefresh()} act={act} />}
            {at.v === "canvas" && project && (
              <Canvas
                key={project.id}
                projectId={project.id}
                cards={[
                  ...threads.filter((t) => t.projectId === project.id).map((t) => ({ id: `t:${t.id}`, title: t.title, kind: "Session" as const })),
                  ...state.ideas.filter((i) => i.projectId === project.id && !i.dismissed).map((i) => ({ id: `i:${i.id}`, title: i.title, kind: "Idea" as const })),
                ]}
                onOpen={(id) => go(id.startsWith("t:") ? { v: "chat", id: id.slice(2) } : { v: "ideas" })}
                onBack={() => go({ v: "project", id: project.id })}
              />
            )}
            {at.v === "preview" && project && (
              <PreviewPanel
                key={project.id}
                projectId={project.id}
                onBack={() => go({ v: "project", id: project.id })}
                onSend={(text) => (setSeed({ id: project.id, text }), go({ v: "project", id: project.id }))}
              />
            )}
            {at.v === "project" && project && (
              <ProjectPage
                key={project.id}
                p={project}
                bots={bots}
                threads={threads}
                projects={shown}
                runningIds={runningIds}
                act={act}
                ideas={state.ideas.filter((i) => !i.dismissed && i.projectId === project.id)}
                onStartIdea={(i) => startIn(project.id, ideaText(i))}
                onAddIdea={p.onIdea}
                onFolder={inCode ? onCodeFolder : undefined}
                onChat={(id) => go({ v: "chat", id })}
                onAll={() => go({ v: "projects" })}
                onUseBot={(id) => {
                  setDraftBot(id);
                  document.querySelector<HTMLTextAreaElement>(".oh2 .page textarea")?.focus();
                }}
                composer={starter(tr("New chat in {name}", { name: project.name }), project.id)}
                tools={
                  inCode && (
                    <>
                      <button type="button" className="ic" aria-label={tr("Canvas")} title={tr("Canvas")} onClick={() => go({ v: "canvas", id: project.id })}>
                        <Icon n="route" />
                      </button>
                      <button type="button" className="ic" aria-label={tr("Preview")} title={tr("Preview")} onClick={() => go({ v: "preview", id: project.id })}>
                        <Icon n="panel" />
                      </button>
                    </>
                  )
                }
              />
            )}
          </main>

          {railBot && rail && (
            <Rail
              kind={rail.kind}
              bots={mine}
              bot={railBot}
              projects={projects}
              act={act}
              working={running && !asks}
              onPick={(bot) => setRail({ ...rail, bot })}
              onMemory={solo ? undefined : (id) => openMemory(`bot:${id}`)} // a window with one chat has no other screens
              onOpenProject={(id) => go({ v: "project", id })}
              onClose={() => setRail(null)}
              onDelete={() => setDropBot(railBot)}
            />
          )}
          {showChanges && thread && (
            <ChangesPanel
              title={inProject?.name ?? named(thread.title)}
              folder={inProject?.folder}
              files={changesEntry?.files ?? []}
              more={changesEntry?.more ?? 0}
              loaded={changesEntry !== undefined}
              loading={changesLoading}
              error={changesError}
              onRefresh={() => refreshChanges(thread.id)}
              onClose={() => setChangesOpen(false)}
            />
          )}
        </div>

        {settings && (
          <SettingsLayer
            first={settings}
            firstProvider={first.provider}
            firstConnector={first.connector}
            bin={state.deletedBots}
            onDeleteBot={setDropBot}
            onSetup={() => void openSetup()}
            me={me}
            code={inCode}
            settings={state.settings}
            onSettings={p.onSettings}
            bots={bots}
            projects={shown}
            onTasks={() => go({ v: "tasks" })}
            onMemory={solo ? undefined : () => openMemory()}
            memory={p.memory}
            act={act}
            ui={ui}
            setUi={setUi}
            engineOk={p.engineOk}
            limits={p.limits}
            threads={everything}
            stats={p.hudStats}
            limit={p.limit}
            freeModels={p.freeOn ? p.freeModels : null}
            onSaveFreeModels={p.onSaveFreeModels}
            onEditBot={(id) => {
              p.onMode("personal");
              setView({ v: "chat", id: homeId(id) }, "personal");
              setRail(openPanel(null, "settings", id));
            }}
            onClose={() => setSettings(null)}
          />
        )}
        {dropBot && <DeleteBot bot={dropBot} threads={state.threads} act={act} onClose={() => setDropBot(null)} onDeleted={() => setRail(null)} />}
        {setupErr && (
          <Dialog title={tr("Saving failed")} onClose={() => setSetupErr("")}>
            <p className="err" role="alert">{setupErr}</p>
          </Dialog>
        )}
        {form === "project" && <ProjectForm code={inCode} act={act} onClose={() => setForm(null)} onDone={(id) => go({ v: "project", id })} />}
        {fresh && (
          <Dialog title={tr("New bot")} ok={tr("Create")} onClose={() => setFresh(null)} run={(f) => newBot({ ...fresh, name: String(f.get("name")) })}>
            {fresh.name && <BotPic bot={fresh as BotPreset} size={64} />}
            <label>
              {tr("Name")}
              <input name="name" defaultValue={fresh.name ?? tr("New bot")} maxLength={20} required autoFocus />
            </label>
          </Dialog>
        )}
        {asking &&
          (shown.some((x) => !x.archived) ? (
            <Dialog title={tr("Start in which project?")} ok={tr("Start")} onClose={() => setAsking(null)} run={async (f) => (void startIn(String(f.get("project")), ideaText(asking)), null)}>
              <label>
                {tr("Project")}
                <select name="project" required autoFocus>
                  {shown.filter((x) => !x.archived).map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
            </Dialog>
          ) : (
            <Dialog title={tr("Start in which project?")} ok={tr("New project")} onClose={() => setAsking(null)} run={async () => (setForm("project"), null)}>
              <p>{tr("There is no project yet.")}</p>
            </Dialog>
          ))}
        {form === "group" && (
          <Dialog
            title={tr("New group")}
            ok={tr("Create")}
            onClose={() => setForm(null)}
            run={async (f) => {
              const ids = f.getAll("bot");
              if (ids.length < 2) return tr("Pick at least two bots.");
              const { id, error } = await act({ action: "chat.create", bots: ids, title: f.get("title") });
              if (id) setView({ v: "chat", id });
              setNavOpen(false);
              return error ?? null;
            }}
          >
            <label>
              {tr("Name")}
              <input name="title" maxLength={60} required autoFocus />
            </label>
            <div className="pl">
              {bots.map((b) => (
                <label key={b.id} className="row">
                  <input type="checkbox" name="bot" value={b.id} />
                  <BotPic bot={b} size={30} />
                  <span className="t">{b.name}</span>
                </label>
              ))}
            </div>
          </Dialog>
        )}
      </div>
      {appNotice && (
        <div
          role="status"
          className="oh2-vars fixed top-16 left-1/2 z-[60] flex w-max max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-3xl border border-[var(--line)] bg-[var(--pop)] py-1.5 pr-1.5 pl-4 text-[13px] text-[var(--ink)] shadow-[0_6px_20px_var(--shadow-color)]"
        >
          <span>{appNotice.text}</span>
          <button
            type="button"
            onClick={() => {
              setUi(appNotice.undo);
              setAppNotice(null);
            }}
            className="h-[30px] rounded-full bg-[var(--accent)] px-3.5 text-[12px] font-semibold text-[var(--on-accent)] cursor-pointer"
          >
            {tr("Undo")}
          </button>
          <button
            type="button"
            onClick={() => setAppNotice(null)}
            className="h-[30px] rounded-full px-3 text-[12px] text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--ink)] cursor-pointer"
          >
            {tr("Close")}
          </button>
        </div>
      )}
      {search && (
        <div className="oh2-vars">
          <GlobalSearchModal threads={threads.filter((t) => !t.incognito)} onClose={() => setSearch(false)} onSelectThread={(id) => go({ v: "chat", id })} />
        </div>
      )}
    </MotionConfig>
  );
}
