"use client";

import React, { useEffect, useRef, useState } from "react";
import { MAX_FACT, type Bot, type PersonalProject } from "@/lib/personal";
import { memoryCount, memoryGroups, type MemoryGroup, type Stored } from "@/lib/memory-view";
import { tr } from "@/lib/i18n";
import { BotPic } from "./BotPic";
import type { Act } from "./Chat";
import { Dialog, Icon, ProjectIcon } from "./ui";

const UNDO_MS = 9000;
const groupName = (g: MemoryGroup) => (g.id === "" || g.id === "?" ? tr(g.name) : g.name); // the others are bots
const post = async (body: object): Promise<Stored> => {
  const r = await fetch("/api/workspace", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const d = await r?.json().catch(() => null);
  if (!r?.ok || !d?.stored) throw new Error(d?.error ?? tr("Could not save."));
  return d.stored;
};

type Props = { memory: string; bots: Bot[]; projects: PersonalProject[]; first?: string; paused: boolean; onPause: (on: boolean) => Promise<string | null | undefined>; onBack: () => void; onChange: () => void; act: Act };

// Everything the bots remember, on its own address (/memory).
export function Memory({ memory, bots, projects, first = "", paused, onPause, onBack, onChange, act }: Props) {
  const [stored, setStored] = useState<Stored | null>(null);
  const [slow, setSlow] = useState(false); // under a second there is nothing to say
  const [round, setRound] = useState(0);
  const [find, setFind] = useState("");
  const [only, setOnly] = useState(first); // "", "bot:<id>" or "project:<id>": what counts there
  const [open, setOpen] = useState<{ how: "add" | "edit" | "clear"; fact?: string } | null>(null);
  const [err, setErr] = useState("");
  const [length, setLength] = useState(0);
  const [saving, setSaving] = useState(false);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => setOnly(first), [first]);
  const ready = !!stored;
  useEffect(() => void page.current?.querySelector(".mem-chip[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "center" }), [ready, first]);
  useEffect(() => {
    let on = true;
    const t = setTimeout(() => on && setSlow(true), 400);
    fetch("/api/workspace")
      .then((r) => r.json())
      .then((d) => (d.stored ? on && (setStored(d.stored), setErr("")) : Promise.reject()))
      .catch(() => on && setErr("load"));
    return () => ((on = false), clearTimeout(t));
  }, [memory, round]);

  // Forgetting shows at once and happens when the undo is over, so an undo puts it back in the very same place.
  const [gone, setGone] = useState<string[]>([]);
  const goneRef = useRef<string[]>([]);
  const timer = useRef(0);
  const mark = (l: string[]) => setGone((goneRef.current = l));
  const save = (body: object) => post(body).then((s) => (setStored(s), onChange())); // the count in the header follows
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  const settle = () => {
    clearTimeout(timer.current);
    const facts = goneRef.current;
    if (!facts.length) return sending.current; // it may still be on its way
    goneRef.current = [];
    return (sending.current = save({ action: "memory.remove", facts }).catch((e: Error) => setErr(e.message)).then(() => setGone(goneRef.current)));
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  const wait = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void settleRef.current(), UNDO_MS);
  };
  const forget = (fact: string) => {
    // The next row takes the focus, so the keyboard goes on.
    const rows = [...(page.current?.querySelectorAll<HTMLElement>(".mem-row>button:first-child") ?? [])];
    const i = rows.findIndex((r) => r.textContent === fact);
    mark([...goneRef.current, fact]);
    wait();
    setTimeout(() => (rows[i + 1] ?? rows[i - 1])?.focus({ preventScroll: true }), 0);
  };
  const undo = () => {
    mark(goneRef.current.slice(0, -1));
    if (goneRef.current.length) wait();
    else clearTimeout(timer.current);
  };
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const leave = () => void settleRef.current();
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key !== "z" || !goneRef.current.length || (e.target as HTMLElement).closest?.("input,textarea,dialog")) return;
      e.preventDefault();
      undoRef.current();
    };
    addEventListener("pagehide", leave);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("pagehide", leave);
      removeEventListener("keydown", key);
      leave();
    };
  }, []);

  const project = only.startsWith("project:") ? projects.find((x) => `project:${x.id}` === only) : undefined;
  const off = project?.useAccountMemory === false;
  const groups = stored && !off ? memoryGroups(stored, bots, { find, gone, only: project ? (project.bots.length ? project.bots : ["-"]) : only ? [only.slice(4)] : [] }) : [];
  const total = stored ? memoryCount(stored) - gone.length : 0;
  const live = projects.filter((x) => !x.archived);
  const keys = (e: React.KeyboardEvent) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".mem-row>button:first-child")];
    const row = (e.target as HTMLElement).closest(".mem-row");
    const i = rows.findIndex((r) => r.parentElement === row);
    if (i < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      rows[i + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
    } else if (e.key === "Backspace" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      forget(rows[i].textContent!);
    }
  };
  const chip = (id: string, name: React.ReactNode) => (
    <button key={id} type="button" className="mem-chip" aria-pressed={only === id} onClick={() => setOnly(id)}>
      {name}
    </button>
  );
  const add = (
    <button type="button" className="btn p" onClick={() => (setLength(0), setOpen({ how: "add" }))}>
      <Icon n="plus" size={16} />
      {total ? tr("Add") : tr("First memory")}
    </button>
  );

  return (
    <>
    <div className="scroll">
      <div className="page mem" ref={page}>
        <button type="button" className="back" onClick={onBack}>
          <Icon n="back" size={15} />
          {tr("Back")}
        </button>
        <div className="top">
          <h1>{tr("Memory")}</h1>
          {stored && (
            <button type="button" className="btn q" aria-pressed={paused} disabled={saving} onClick={async () => (setSaving(true), setErr((await onPause(!paused)) ?? ""), setSaving(false))}>
              {paused ? tr("Resume") : tr("Pause")}
            </button>
          )}
          {total > 0 && add}
        </div>
        {paused && (
          <p className="mem-off" role="status">
            <Icon n="moon" size={16} />
            {tr("Paused: bots read and save nothing. Your memories stay here.")}
          </p>
        )}
        {err && err !== "load" && <p className="err" role="alert">{err}</p>}
        {err === "load" && (
          <div className="empty" role="alert">
            {stored ? tr("Could not refresh. This is what was here before.") : tr("Could not load the memory. Your chats still work.")}
            <button type="button" className="btn" onClick={() => setRound((n) => n + 1)}>{tr("Try again")}</button>
          </div>
        )}
        {!stored && !err && slow && (
          <div role="status" aria-label={tr("Loading memory")}>
            <div className="sk" style={{ height: 40, borderRadius: 12, margin: "0 0 14px" }} />
            {[62, 44, 70, 52].map((w) => <div key={w} className="sk" style={{ width: `${w}%`, margin: "22px 10px" }} />)}
          </div>
        )}
        {stored && total === 0 && err !== "load" && (
          <div className="mem-none">
            {bots[0] && <BotPic bot={bots[0]} size={120} state="asleep" />}
            <p>{tr("What you tell your bots to remember stays here, so you never say it twice.")}</p>
            {add}
          </div>
        )}
        {stored && total > 0 && (
          <>
            <label className="find">
              <Icon n="find" size={16} />
              <input type="search" aria-label={tr("Search memory")} placeholder={tr("Search memory")} value={find} onChange={(e) => setFind(e.target.value)} />
            </label>
            <div className="mem-chips" role="group" aria-label={tr("Counts for")}>
              {chip("", tr("All"))}
              {bots.map((b) => chip(`bot:${b.id}`, <><BotPic bot={b} size={20} />{b.name}</>))}
              {live.map((x) => chip(`project:${x.id}`, <><ProjectIcon p={x} size={18} />{x.name}</>))}
            </div>
            <div onKeyDown={keys}>
              {groups.map((g) => (
                <section key={g.id} aria-label={groupName(g)}>
                  <h2>{groupName(g)}</h2>
                  {g.facts.map((f) => (
                    <div key={f} className="mem-row">
                      <button type="button" title={tr("Edit")} onClick={() => (setLength(f.length), setOpen({ how: "edit", fact: f }))}>{f}</button>
                      {stored.late[g.id]?.includes(f) && <small>{tr("Only when it fits")}</small>}
                      <button type="button" className="ic s" aria-label={tr("Forget: {text}", { text: f })} title={tr("Forget")} onClick={() => forget(f)}>
                        <Icon n="trash" size={16} />
                      </button>
                    </div>
                  ))}
                </section>
              ))}
            </div>
            {!groups.length && (
              <div className="empty" role="status">
                {off ? tr("Memory is off in {name}", { name: project!.name }) : find ? tr('Nothing found for "{text}"', { text: find }) : tr("Nothing remembered here yet")}
                {(find || only) && <button type="button" className="btn" onClick={() => (setFind(""), setOnly(""))}>{tr("Clear filter")}</button>}
              </div>
            )}
            {!find && !only && (
              <button type="button" className="row bad mem-all" onClick={() => void settle().then(() => setOpen({ how: "clear" }))}>
                <Icon n="trash" />
                {tr("Forget everything")}
              </button>
            )}
          </>
        )}
      </div>
    </div>
      {gone.length > 0 && (
        <div className="undo" role="status" onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={wait} onFocus={() => clearTimeout(timer.current)} onBlur={wait}>
          <span>{gone.length === 1 ? tr("Forgotten") : tr("{n} forgotten", { n: gone.length })}</span>
          <button type="button" className="btn" onClick={undo}>{tr("Undo")}</button>
        </div>
      )}
      {(open?.how === "add" || open?.how === "edit") && (
        <Dialog
          title={open.how === "add" ? tr("New memory") : tr("Edit memory")}
          ok={tr("Save")}
          onClose={() => setOpen(null)}
          run={async (f) => {
            const text = String(f.get("next")).trim();
            await settle(); // forgotten first: writing the same text again must keep it
            if (open.how === "add") {
              const { error } = await act({ action: "memory.add", fact: text, botId: String(f.get("bot")) });
              if (!error) setRound((n) => n + 1); // a bot's own fact does not change the shared file
              return error ?? null;
            }
            if (text === open.fact) return null;
            return save({ action: "memory.edit", fact: open.fact, next: text }).then(() => null, (e: Error) => e.message);
          }}
        >
          <label>
            {tr("Remember")}
            <textarea name="next" rows={3} maxLength={MAX_FACT} defaultValue={open.fact} required autoFocus onChange={(e) => setLength(e.target.value.length)} />
          </label>
          {length > MAX_FACT - 60 && <small className="num" role="status">{length}/{MAX_FACT}</small>}
          {open.how === "add" ? (
            <label>
              {tr("For")}
              <select name="bot" defaultValue={only.startsWith("bot:") ? only.slice(4) : ""}>
                <option value="">{tr("All bots")}</option>
                {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          ) : (
            <button type="button" className="row bad" onClick={(e) => (e.currentTarget.closest("dialog")!.close(), forget(open.fact!))}>
              <Icon n="trash" />
              {tr("Forget")}
            </button>
          )}
        </Dialog>
      )}
      {open?.how === "clear" && (
        <Dialog title={total === 1 ? tr("Forget 1 memory?") : tr("Forget all {n} memories?", { n: total })} ok={tr("Forget everything")} bad onClose={() => setOpen(null)} run={() => save({ action: "memory.clear", count: total }).then(() => (setRound((n) => n + 1), null), (e: Error) => (setRound((n) => n + 1), e.message))}>
          <p>{tr("This cannot be undone. Your chats stay.")}</p>
        </Dialog>
      )}
    </>
  );
}
