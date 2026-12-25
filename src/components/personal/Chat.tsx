"use client";

import { motion } from "motion/react";
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "@/components/Markdown";
import { takeAppActions } from "@/lib/app-actions";
import { modelLabel, type Pick } from "@/lib/models";
import { starters } from "@/lib/bot-presets";
import { greeting, readable } from "@/lib/ui-u2";
import { homeId, splitGroup, type Bot, type PersonalProject } from "@/lib/personal";
import { countOf } from "@/lib/slim";
import type { ChatMessage, ChatThread, PendingApproval } from "@/lib/types";
import { lang, mark, tr } from "@/lib/i18n";
import { CursorBot } from "../code/CursorBot";
import { ApprovalCard } from "./Ask";
import { BotFace, BotPic, cheer, still, type Waits } from "./BotPic";
import { FailNotice, type FailActions } from "./FailNotice";
import { MOVE } from "./motion";
import { choosePick, reasonText } from "./picker";
import { Dialog, Icon, Item, Menu, ProjectIcon, named } from "./ui";

export type Act = (a: Record<string, unknown>) => Promise<{ id?: string; error?: string }>;
export const botsOf = (t: ChatThread, bots: Bot[]) => bots.filter((b) => t.bots?.includes(b.id));

const DONE: Partial<Record<PendingApproval["status"], string>> = { allowed_once: mark("Allowed"), always_allowed: mark("Allowed"), denied: mark("Denied"), expired: mark("Expired"), blocked: mark("Blocked") };

const Message = memo(function Message({ m, bots, approval, active, onApprove, onRerunTask, taskId, wait, onBot, onReuse }: { onReuse: (text: string) => void; onBot: (id: string, from: "hello" | "message") => void; m: ChatMessage; bots: Bot[]; approval?: PendingApproval; active?: boolean; onApprove: (id: string, d: "deny" | "allow_once") => void; onRerunTask?: (taskId: string) => void; taskId?: string; wait: boolean; lang: string }) {
  if (approval?.questions)
    return approval.status === "pending" ? null : approval.answers ? (
      <dl className="qa">
        {approval.questions.map((q) => (
          <div key={q.question}>
            <dt>{q.question}</dt>
            <dd>{approval.answers![q.question]}</dd>
          </div>
        ))}
      </dl>
    ) : (
      <p className="act">
        <Icon n="x" size={14} />
        {approval.status === "denied" ? tr("Questions skipped") : tr("Questions expired")}
      </p>
    );
  if (approval)
    return approval.status === "pending" ? (
      <ApprovalCard active={active} ask={{ title: approval.title, command: approval.description, card: approval.card }} onDecide={(d) => onApprove(approval.id, d === "deny" ? "deny" : "allow_once")} />
    ) : (
      <p className="act" role="status">
        <Icon n={approval.status === "allowed_once" || approval.status === "always_allowed" ? "ok" : "x"} size={14} />
        {tr(DONE[approval.status]!)}
        <span className="t">
          {tr(approval.title)}
          {approval.description && <code>{readable(approval.description)}</code>}
        </span>
        {approval.status === "expired" && (approval.taskId || taskId) && onRerunTask && (
          <button type="button" className="btn-inline" onClick={() => onRerunTask(approval.taskId || taskId!)}>
            {tr("Re-run task")}
          </button>
        )}
      </p>
    );
  if (m.role === "system") return m.approvalId ? null : <div className="time">{tr(m.content)}</div>;
  if (m.role === "user")
    return (
      <div className={`me${wait ? " wait" : ""}`}>
        <Markdown text={m.content} />
        {!wait && (
          <button type="button" className="act" aria-label={tr("Edit and send again")} title={tr("Edit and send again")} onClick={() => onReuse(m.content)}>
            <Icon n="edit" size={14} />
          </button>
        )}
      </div>
    );
  if (m.fail) return null; // ChatLog draws the notice
  const { text, change } = takeAppActions(m.content);
  const shownText = text || (Object.keys(change).length ? tr("Done.") : ""); // an answer can be the settings block alone
  const parts = bots.length > 1 ? splitGroup(shownText, bots) : [{ bot: null, text: shownText }];
  return (
    <>
      {parts.map((p, i) => (
        <div key={i} className="them">
          {p.bot && (
            <button type="button" className="by" aria-label={tr("Brain of {name}", { name: p.bot.name })} onClick={() => onBot(p.bot!.id, "message")}>
              <BotPic bot={p.bot} size={24} />
              {p.bot.name}
            </button>
          )}
          <Markdown text={p.text} />
          {m.route?.note && i === parts.length - 1 && <p className="src">{m.route.note}</p>}
          {p.text && (
            <button type="button" className="act" aria-label={tr("Copy")} title={tr("Copy")} onClick={(e) => void copy(e.currentTarget, p.text)}>
              <Icon n="copy" size={14} />
              <Icon n="ok" size={14} />
            </button>
          )}
        </div>
      ))}
    </>
  );
});

// The tick shows for a moment in place of the icon.
async function copy(button: HTMLElement, text: string) {
  await navigator.clipboard.writeText(text);
  button.classList.add("done");
  setTimeout(() => button.classList.remove("done"), 1500);
}

// Which model, and which key or login, gave an answer. Under the last one also why, with one click to another model for this chat.
function Badge({ m, pick, onPick }: { m: ChatMessage; pick?: Pick; onPick?: (p: Pick) => void }) {
  const [back, setBack] = useState(""); // the answer under which the owner went back to Auto
  const r = m.route;
  if (!r || (!pick && !r.account)) return null;
  const other = r.model.includes("opus-5-6") ? "claude-sonnet-5-6" : "claude-opus-5-6";
  const to = (model: string) => onPick!(choosePick({ ...pick!, effort: "auto" }, model));
  const facts = pick ? [r.auto && tr("Auto"), modelLabel(r.model), r.account && named(r.account.name), r.auto && reasonText(r.auto), r.skills?.length && tr("Skills: {list}", { list: r.skills.join(", ") })] : [modelLabel(r.model), r.account!.name];
  return (
    <div className="badge">
      <span>{facts.filter(Boolean).join(" · ")}</span>
      {pick &&
        (back === m.id && pick.model === "auto" ? (
          <span>{tr("Next answer: Auto")}</span>
        ) : (
          <button type="button" onClick={() => (pick.model === "auto" ? to(other) : (setBack(m.id), to("auto")))}>
            {pick.model === "auto" ? tr("Use {name}", { name: modelLabel(other) }) : tr("Back to Auto")}
          </button>
        ))}
    </div>
  );
}

let greeted = false; // the entrance plays once per opened app, not for every new chat

export function ChatLog({ name, thread, bots, approvals, onApprove, onRerunTask, pick, onPick, onAgain, onProviders, running, waiting = [], loadFailed, onRetry, onBot, onStarter, top }: { top?: React.ReactNode; /* checks of the setup bot, above the messages */ waiting?: string[]; loadFailed?: boolean; onRetry?: () => void; name: string; onStarter: (text: string) => void; thread: ChatThread; onBot: (id: string, from: "hello" | "message") => void; bots: Bot[]; approvals: PendingApproval[]; onApprove: (id: string, d: "deny" | "allow_once") => void; onRerunTask?: (taskId: string) => void; running: boolean } & FailActions) {
  const open = approvals.find((a) => a.threadId === thread.id && a.status === "pending");
  const firstOpen = open?.questions ? undefined : open?.id; // the oldest request gets the keys
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true); // follow the answer, unless you scrolled up to read
  const n = thread.messages.length;
  const last = thread.messages.at(-1);
  // An answer that failed while this chat was open is told at once; one that was already there is not.
  const heard = useRef("");
  if (running) heard.current = thread.id;
  else if (heard.current !== thread.id) heard.current = "";
  const queued = !!last && waiting.includes(last.id);
  const unloaded = !n && countOf(thread) > 0;
  useLayoutEffect(() => {
    stick.current = true;
  }, [thread.id]);
  useLayoutEffect(() => {
    if (last?.role === "user") stick.current = true;
    if (top && !n) return; // the checks are read from the top
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [thread.id, n, last?.content, last?.role, running]);
  // A message you send flies from the chat bar to its place.
  const before = useRef({ id: thread.id, n });
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { id: thread.id, n };
    if (was.id !== thread.id || n <= was.n || last?.role !== "user" || still()) return;
    const me = [...(box.current?.querySelectorAll<HTMLElement>(".me") ?? [])].at(-1);
    const bar = box.current?.parentElement?.querySelector(".f .box");
    if (!me || !bar) return;
    const y = bar.getBoundingClientRect().top - me.getBoundingClientRect().top;
    me.animate([{ transform: `translateY(${y}px) scale(.96)`, opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(0.23,1,0.32,1)" });
  }, [thread.id, n, last?.role]);
  // The same values between renders, so finished messages are not drawn again for every piece of a new answer.
  const mine = useMemo(() => botsOf(thread, bots), [thread.bots?.join(), bots]);
  const approveRef = useRef(onApprove);
  approveRef.current = onApprove;
  const approve = useCallback((id: string, d: "deny" | "allow_once") => approveRef.current(id, d), []);
  const botRef = useRef(onBot);
  botRef.current = onBot;
  const openBot = useCallback((id: string, from: "hello" | "message") => botRef.current(id, from), []);
  const starterRef = useRef(onStarter);
  starterRef.current = onStarter;
  const reuse = useCallback((text: string) => starterRef.current(text), []);
  const [hello, setHello] = useState(""); // the clock of this computer, so not during server rendering
  useEffect(() => setHello(greeting(new Date().getHours())), [thread.id]);
  const [first] = useState(() => !greeted);
  const empty = n === 0 && !unloaded;
  useEffect(() => {
    if (empty) greeted = true;
  }, [empty]);
  return (
    <div className="scroll" ref={box} onScroll={(e) => (stick.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 80)}>
      <div className="col" role="log" aria-label={tr("Chat")} aria-busy={running || queued || (unloaded && !loadFailed)}>
        {unloaded &&
          (loadFailed ? (
            <div className="time" role="alert">
              {tr("This chat could not be loaded.")}{" "}
              <button type="button" className="b" onClick={onRetry}>
                {tr("Try again")}
              </button>
            </div>
          ) : (
            <>
              <span className="sr">{tr("Loading chat")}</span>
              {[62, 44].map((w) => (
                <React.Fragment key={w}>
                  <div className="me" aria-hidden="true" style={{ width: `${w}%` }}>
                    <div className="sk" />
                  </div>
                  <div className="them" aria-hidden="true">
                    <div className="sk" style={{ width: 380, maxWidth: "92%" }} />
                    <div className="sk" style={{ width: 310, maxWidth: "76%" }} />
                    <div className="sk" style={{ width: 170, maxWidth: "44%" }} />
                  </div>
                </React.Fragment>
              ))}
            </>
          ))}
        {empty && (
          <div className={`hello${first ? " first" : ""}`} key={thread.id}>
            <div>
              {mine.length > 0 ? (
                mine.slice(0, 3).map((b) => (
                  <button key={b.id} type="button" aria-label={tr("Brain of {name}", { name: b.name })} onClick={() => onBot(b.id, "hello")}>
                    <motion.span className="fly" layoutId={`bot-${thread.id}-${b.id}`} transition={MOVE.avatar}>
                      <BotPic bot={b} size={mine.length > 1 ? 96 : 160} live />
                    </motion.span>
                  </button>
                ))
              ) : (
                <CursorBot working={false} say="" />
              )}
            </div>
            <h1>{hello && [tr(hello), name].filter(Boolean).join(", ")}</h1>
            {thread.incognito && <p className="src">{tr("Private chat · no memory, deleted when closed")}</p>}
            {mine.length === 1 && !top && (
              <div className="starts">
                {starters(mine[0].job).map((key) => {
                  const s = tr(key);
                  return (
                    <button key={key} type="button" onClick={() => onStarter(s)}>
                      {s.endsWith(" ") ? `${s.replace(/\s?:? $/, "")}…` : s}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {top}
        {thread.messages.map((m) => (
          <React.Fragment key={m.id}>
            {m.fail && <FailNotice m={m} fail={m.fail} fresh={!!heard.current} last={m === last && !running} pick={pick} onPick={onPick} onAgain={onAgain} onProviders={onProviders} />}
            <Message onReuse={reuse} m={m} bots={mine} approval={m.approvalId ? approvals.find((a) => a.id === m.approvalId) : undefined} active={m.approvalId === firstOpen} onBot={openBot} onApprove={approve} onRerunTask={onRerunTask} taskId={thread.task} wait={waiting.includes(m.id)} lang={lang()} />
            {!m.fail && m.role === "assistant" && (m !== last ? <Badge m={m} /> : !running && <Badge m={m} pick={pick} onPick={onPick} />)}
          </React.Fragment>
        ))}
        {running && !queued && !open && !unloaded && last?.role !== "assistant" && (
          <div className="them" aria-hidden="true">
            <div className="sk" style={{ width: 380, maxWidth: "92%" }} />
            <div className="sk" style={{ width: 310, maxWidth: "76%" }} />
            <div className="sk" style={{ width: 170, maxWidth: "44%" }} />
          </div>
        )}
      </div>
    </div>
  );
}

// The bots sit on the message box. A tap opens the brain of that bot.
export function Sitters({ chat, bots, running, doing, asks, open, onOpen }: { chat: string; open: string | null; bots: Bot[]; doing: string; running: boolean; asks: string; onOpen: (id: string) => void }) {
  const [say, setSay] = useState("");
  useEffect(() => setSay(asks || (running ? doing || tr("Working") : "")), [asks, running, doing]);
  return (
    <div className={`sit${asks ? " asks" : ""}`}>
      {bots.slice(0, 2).map((b) => (
        <button
          key={b.id}
          type="button"
          className={b.look?.style === "glass" ? "gl" : undefined}
          aria-label={tr("Brain of {name}", { name: b.name })}
          aria-expanded={open === b.id}
          onClick={(e) => {
            cheer(e.currentTarget);
            onOpen(b.id);
          }}
        >
          <motion.span className="fly" layoutId={`bot-${chat}-${b.id}`} transition={MOVE.avatar}>
            <BotPic bot={b} size={88} live onChatBar working={running && !asks} />
          </motion.span>
        </button>
      ))}
      <span className={`say${say ? " on" : ""}`} role="status">
        {say}
      </span>
    </div>
  );
}

type Ask = "rename" | "bot" | "move" | "delete" | null;
// Options of one chat: in the header, and behind the dots in a project.
export function ChatMenu({ thread, projects, isCode, act, running, onGone, onDeleteBot, ...btn }: { onDeleteBot?: () => void; thread: ChatThread; projects: PersonalProject[]; isCode?: boolean; act: Act; running: boolean; onGone: () => void; label: string; className: string; style?: React.CSSProperties; face: React.ReactNode }) {
  const [ask, setAsk] = useState<Ask>(null);
  const [failed, setFailed] = useState("");
  const own = !isCode && !!thread.home && thread.id === homeId(thread.bots?.[0] ?? "");
  const run = async (a: Record<string, unknown>) => (await act({ id: thread.id, ...a })).error ?? null;
  // Menu items have no dialog of their own to show what went wrong.
  const quick = async (a: Record<string, unknown>) => setFailed((await run(a)) ?? "");
  const live = isCode ? [] : projects.filter((p) => !p.archived && p.id !== thread.projectId);
  return (
    <>
      <Menu {...btn}>
        {(close) => {
          const to = (a: Ask) => () => (setAsk(a), close());
          return (
            <>
              {!matchMedia("(max-width:760px)").matches && (
                <Item icon="open" onClick={() => (window.open(`/?chat=${encodeURIComponent(thread.id)}`, "_blank"), close())}>
                  {tr("Open in new window")}
                </Item>
              )}
              <Item icon="edit" disabled={running || !countOf(thread)} onClick={() => (void quick({ action: "chat.fresh" }), close())}>
                {tr("New topic")}
              </Item>
              {own && onDeleteBot && (
                <>
                  <Item icon="file" onClick={to("bot")}>
                    {tr("Rename")}
                  </Item>
                  <hr />
                  <Item icon="trash" bad disabled={running} onClick={() => (close(), onDeleteBot())}>
                    {tr("Delete bot")}
                  </Item>
                </>
              )}
              {!own && (
                <>
                  <Item icon="file" onClick={to("rename")}>
                    {tr("Rename")}
                  </Item>
                  {!thread.home && !thread.incognito && live.length > 0 && (
                    <Item icon="all" onClick={to("move")}>
                      {tr("Move to project")}
                    </Item>
                  )}
                  {!isCode && !thread.home && !thread.incognito && thread.projectId && (
                    <Item icon="x" onClick={() => (void quick({ action: "chat.save", projectId: null }), close())}>
                      {tr("Remove from project")}
                    </Item>
                  )}
                  <hr />
                  <Item icon="trash" bad disabled={running} onClick={to("delete")}>
                    {thread.incognito ? tr("Close & wipe") : tr("Delete")}
                  </Item>
                </>
              )}
            </>
          );
        }}
      </Menu>
      {failed && (
        <Dialog title={tr("Saving failed")} onClose={() => setFailed("")}>
          <p className="err" role="alert">
            {failed}
          </p>
        </Dialog>
      )}
      {ask === "rename" && (
        <Dialog title={tr("Rename chat")} ok={tr("Save")} onClose={() => setAsk(null)} run={(f) => run({ action: "chat.save", title: f.get("title") })}>
          <label>
            {tr("Name")}
            <input name="title" defaultValue={thread.title} maxLength={60} required autoFocus />
          </label>
        </Dialog>
      )}
      {ask === "bot" && (
        <Dialog title={tr("Rename")} ok={tr("Save")} onClose={() => setAsk(null)} run={async (f) => (await act({ action: "bot.save", id: thread.bots?.[0], name: f.get("name") })).error ?? null}>
          <label>
            {tr("Name")}
            <input name="name" defaultValue={thread.title} maxLength={20} required autoFocus />
          </label>
        </Dialog>
      )}
      {ask === "move" && (
        <Dialog title={tr("Move to project")} ok={tr("Move")} onClose={() => setAsk(null)} run={(f) => run({ action: "chat.save", projectId: f.get("p") })}>
          <div className="pl">
            {live.map((p, i) => (
              <label key={p.id} className="row">
                <input type="radio" name="p" value={p.id} defaultChecked={i === 0} />
                <ProjectIcon p={p} />
                <span className="t">{p.name}</span>
              </label>
            ))}
          </div>
        </Dialog>
      )}
      {ask === "delete" && (
        <Dialog
          title={tr("Delete {name}?", { name: named(thread.title) })}
          ok={tr("Delete")}
          bad
          onClose={() => setAsk(null)}
          run={async () => {
            const e = await run({ action: "chat.delete" });
            if (!e) onGone();
            return e;
          }}
        >
          <p>{tr("This cannot be undone.")}</p>
        </Dialog>
      )}
    </>
  );
}

export const ChatFace = ({ thread, bots, size, working, waits }: { thread: ChatThread; bots: Bot[]; size: number; working?: boolean; waits?: Waits }) => <BotFace bots={botsOf(thread, bots)} size={size} working={working} waits={waits} />;
export const Dots = () => <Icon n="dots" />;
