"use client";

import React, { useEffect, useRef, useState } from "react";
import { BotMaker } from "../bots/BotMaker";
import { fromNumbers, type BotLook } from "../bots/shapes";
import { inOrder, saveLater } from "@/lib/ui-u2";
import { suggestPersonality } from "@/lib/bot-presets";
import { CONNECTORS, TONES, suggestConnectors, type Bot, type ConnectorId, type PersonalProject, type Tone } from "@/lib/personal";
import { tr } from "@/lib/i18n";
import { BotPic } from "./BotPic";
import type { PanelKind } from "./bot-panel";
import type { Act } from "./Chat";
import { Dialog, Icon, Item, Logo, Menu, ProjectIcon, Seg, Switch, connectorName, useOwnConnectors } from "./ui";

const Section = ({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) => (
  <section className="sec">
    <div className="hd">
      <h3>{title}</h3>
      {extra}
    </div>
    {children}
  </section>
);

const botSaves = inOrder(); // outside the panel: a save can still be on its way when it closes

type PartProps = { bot: Bot; act: Act; working: boolean };

// The look is shown at once and saved after a pause and on closing. Keyed by bot, so a late save keeps its own bot.
function Look({ bot, act, working }: PartProps) {
  const [look, setLook] = useState<BotLook>(() => bot.look ?? fromNumbers(bot.shape, bot.color));
  const [later] = useState(() => saveLater<BotLook>((v) => void botSaves(() => act({ action: "bot.save", id: bot.id, look: v })), look));
  const [touched, setTouched] = useState(false); // a bot from before the bot maker keeps its own picture until then
  useEffect(() => () => later.flush(), [later]);
  return (
    <BotMaker
      stage={<BotPic bot={touched ? { ...bot, look } : bot} size={132} live working={working} />}
      value={look}
      onChange={(v) => {
        setTouched(true);
        setLook(v);
        later.put(v);
      }}
    />
  );
}


// The part of the memory this bot can use: its own facts, and how many it shares with the others.
function Remembers({ bot, onMemory }: { bot: Bot; onMemory?: (botId: string) => void }) {
  const [stored, setStored] = useState<{ core: string[]; bots: Record<string, string[]> } | null | "failed">(null);
  useEffect(() => {
    let on = true;
    fetch("/api/workspace")
      .then((r) => r.json())
      .then((d) => on && setStored(d.stored ?? "failed"), () => on && setStored("failed"));
    return () => void (on = false);
  }, [bot.id]);
  const own = stored && stored !== "failed" ? (stored.bots[bot.id] ?? []) : [];
  const shared = stored && stored !== "failed" ? stored.core.length : 0;
  return (
    <Section title={tr("Memory")}>
      {stored === null && [70, 52].map((w) => <div key={w} className="sk" role="status" aria-label={tr("Loading memory")} style={{ width: `${w}%` }} />)}
      {stored === "failed" && <p className="err" role="alert">{tr("Could not load the memory.")}</p>}
      {own.length > 0 && (
        <ul className="rem">
          {own.slice(-4).reverse().map((x) => <li key={x}>{x}</li>)}
        </ul>
      )}
      {stored && onMemory && (
        <button type="button" className="li" onClick={() => onMemory(bot.id)}>
          <Icon n="read" size={16} />
          <span className="t">{own.length > 4 ? tr("All {n} memories", { n: own.length }) : own.length ? tr("Open memory") : tr("Nothing of its own yet")}</span>
          {shared > 0 && <span className="num">{tr("{n} shared", { n: shared })}</span>}
          <Icon n="right" size={14} />
        </button>
      )}
    </Section>
  );
}

// What the bot is: name, job, personality, rules and memory.
function Brain({ bot, projects, act, onOpenProject, onMemory }: PartProps & { projects: PersonalProject[]; onOpenProject: (id: string) => void; onMemory?: (botId: string) => void }) {
  const save = (p: Partial<Bot>) => botSaves(() => act({ action: "bot.save", id: bot.id, ...p }));
  const linkedProjects = projects.filter((p) => !p.archived && !p.code && p.bots.includes(bot.id));
  return (
    <>
      <Section title={tr("Name")}>
        <input className="in" style={{ width: "100%" }} aria-label={tr("Bot name")} defaultValue={bot.name} maxLength={20} onBlur={(e) => (e.target.value.trim() ? e.target.value !== bot.name && save({ name: e.target.value }) : (e.target.value = bot.name))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      </Section>
      <Section title={tr("Job")}>
        <textarea className="in" rows={3} aria-label={tr("Job")} defaultValue={bot.job} maxLength={1000} onBlur={(e) => e.target.value !== bot.job && save({ job: e.target.value })} />
      </Section>
      <Section title={tr("Personality")}>
        <Seg label={tr("Personality")} options={(Object.keys(TONES) as Tone[]).map((t) => [t, tr(TONES[t].label)])} value={bot.tone ?? "calm"} onChange={(tone) => save({ tone })} />
        <textarea key={`${bot.id} ${bot.note}`} className="in" rows={2} aria-label={tr("Own note about the personality")} placeholder={tr("Own note")} defaultValue={bot.note ?? ""} maxLength={300} onBlur={(e) => e.target.value.trim() !== (bot.note ?? "") && save({ note: e.target.value })} />
        <div className="acts" style={{ marginTop: 8 }}>
          <button type="button" className="btn q" onClick={() => save(suggestPersonality(bot))}>
            {tr("Auto-match to task")}
          </button>
        </div>
      </Section>
      <Section title={tr("Rules")}>
        <textarea
          id={`rules-${bot.id}`}
          key={`${bot.id} ${bot.rules ?? ""}`}
          className="in"
          rows={3}
          aria-label={tr("Bot rules")}
          placeholder={tr("Always / never rules for this bot")}
          defaultValue={bot.rules ?? ""}
          maxLength={600}
          onBlur={(e) => e.target.value.trim() !== (bot.rules ?? "") && save({ rules: e.target.value })}
        />
      </Section>
      <Remembers bot={bot} onMemory={onMemory} />
      {linkedProjects.length > 0 && (
        <Section title={tr("Projects")}>
          {linkedProjects.map((pr) => (
            <button key={pr.id} type="button" className="li" onClick={() => onOpenProject(pr.id)}>
              <ProjectIcon p={pr} size={20} />
              <span className="t">{pr.name}</span>
            </button>
          ))}
        </Section>
      )}
    </>
  );
}

// How the bot looks and which apps it may use. Deleting it sits apart, at the very bottom.
function Looks({ bot, all, act, working, onDeleted }: PartProps & { all: Bot[]; onDeleted: () => void }) {
  const [plan, setPlan] = useState(false);
  const [del, setDel] = useState(false);
  const save = (p: Partial<Bot>) => botSaves(() => act({ action: "bot.save", id: bot.id, ...p }));
  const add = (l: ConnectorId[]) => save({ connectors: [...bot.connectors, ...l] });
  const sug = suggestConnectors(bot);
  const own = useOwnConnectors()?.connectors;
  const off = [...CONNECTORS, ...(own ?? []).filter((c) => c.enabled)].filter((c) => !bot.connectors.includes(c.id));
  // An own server that was removed is not shown; until the list is in, keep them all.
  const mine = bot.connectors.filter((id) => !own || CONNECTORS.some((c) => c.id === id) || own.some((c) => c.id === id));
  return (
    <>
      <section className="sec look">
        <Look bot={bot} act={act} working={working} />
      </section>
      <Section
        title={tr("Connectors")}
        extra={
          off.length > 0 && (
            <Menu label={tr("Add connector")} className="ic s" face={<Icon n="plus" size={16} />}>
              {(close) => off.map((c) => (
                <Item key={c.id} pre={<Logo id={c.id} />} onClick={() => (add([c.id]), close())}>
                  {c.name}
                </Item>
              ))}
            </Menu>
          )
        }
      >
        {mine.map((id) => (
          <div key={id} className="cn">
            <Logo id={id} />
            <span className="g t">
              {connectorName(id)}
              {own?.some((c) => c.id === id && !c.enabled) && <span className="own-off"> {tr("· Off")}</span>}
            </span>
            <Switch on label={connectorName(id)} onChange={() => save({ connectors: bot.connectors.filter((c) => c !== id) })} />
          </div>
        ))}
        {plan && sug.length > 0 ? (
          <div className="sug">
            {sug.map((id) => (
              <div key={id} className="cn">
                <Logo id={id} />
                <span className="g">
                  <span className="t" style={{ display: "block" }}>
                    {connectorName(id)}
                  </span>
                  <small>{tr(CONNECTORS.find((c) => c.id === id)!.why)}</small>
                </span>
                <button type="button" className="btn q" aria-label={tr("Add {name}", { name: connectorName(id) })} onClick={() => add([id])}>
                  {tr("Add")}
                </button>
              </div>
            ))}
            <div className="acts" style={{ marginTop: 8 }}>
              <button type="button" className="btn" onClick={() => add(sug)}>
                {tr("Add all")}
              </button>
              <button type="button" className="btn q" onClick={() => setPlan(false)}>
                {tr("Not now")}
              </button>
            </div>
          </div>
        ) : (
          sug.length > 0 && (
            <div className="acts" style={{ marginTop: 8 }}>
              <button type="button" className="btn q" onClick={() => setPlan(true)}>
                {tr("Let {name} choose", { name: bot.name })}
              </button>
            </div>
          )
        )}
      </Section>
      {all.length > 1 && (
        <section className="sec far">
          <button type="button" className="row bad" style={{ marginLeft: -8 }} disabled={working} onClick={() => setDel(true)}>
            <Icon n="trash" />
            {tr("Delete bot")}
          </button>
        </section>
      )}
      {del && (
        <Dialog
          title={tr("Delete {name}?", { name: bot.name })}
          ok={tr("Delete")}
          bad
          onClose={() => setDel(false)}
          run={async () => {
            const { error } = await act({ action: "bot.delete", id: bot.id });
            if (!error) onDeleted();
            return error ?? null;
          }}
        >
          <p>{tr("Its chats are deleted too.")}</p>
        </Dialog>
      )}
    </>
  );
}

type RailProps = { kind: PanelKind; bots: Bot[]; bot: Bot; all: Bot[]; projects: PersonalProject[]; act: Act; working: boolean; onPick: (id: string) => void; onOpenProject: (id: string) => void; onMemory?: (botId: string) => void; onClose: () => void; onDeleted: () => void };

// One of the two menus of a bot, beside the chat (see bot-panel.ts for which entry opens which).
export function Rail({ kind, bots, bot, all, projects, act, working, onPick, onOpenProject, onMemory, onClose, onDeleted }: RailProps) {
  const railRef = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!railRef.current?.contains(document.activeElement)) opener.current = document.activeElement;
  }, [kind, bot.id]);
  // Back to where it was opened, or to the bot at the top when that is gone.
  const close = () => {
    const had = railRef.current?.contains(document.activeElement);
    const to = opener.current?.isConnected && opener.current !== document.body ? opener.current : document.querySelector(".oh2 header .pill[aria-expanded]");
    if (had) (to as HTMLElement | null)?.focus({ preventScroll: true });
    onCloseRef.current();
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open],.pop.open")) return;
      e.preventDefault();
      close();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const label = kind === "brain" ? tr("Brain of {name}", { name: bot.name }) : tr("Look and apps of {name}", { name: bot.name });
  return (
    <section ref={railRef} className="rail" data-panel={kind} aria-label={label}>
      <div className="rh">
        {bots.length > 1 ? <Seg label={tr("Bot")} options={bots.map((b) => [b.id, b.name])} value={bot.id} onChange={onPick} /> : <h2 className="t">{kind === "brain" ? bot.name : tr("Look and apps")}</h2>}
        <button type="button" className="ic s" aria-label={tr("Close")} onClick={close}>
          <Icon n="x" size={16} />
        </button>
      </div>
      <div className="rb" key={`${bot.id} ${kind}`}>
        {kind === "brain" ? (
          <Brain bot={bot} projects={projects} act={act} working={working} onOpenProject={onOpenProject} onMemory={onMemory} />
        ) : (
          <Looks bot={bot} all={all} act={act} working={working} onDeleted={onDeleted} />
        )}
      </div>
    </section>
  );
}
