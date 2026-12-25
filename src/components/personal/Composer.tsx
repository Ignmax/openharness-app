"use client";

import { awakeCommand } from "./PhoneSettings";
import React, { useEffect, useRef, useState } from "react";
import { readDraft, saveDraft } from "./drafts";
import { fmtTokens, type HudStats } from "@/lib/hud";
import type { Question } from "@/lib/questions";
import { tr } from "@/lib/i18n";
import { focusComposer, QuestionPanel, useAnswers } from "./Ask";
import { ModelPicker, type PickerProps } from "./ModelPicker";
import { LIMITS, contextOf, tone } from "./picker";
import { GLASS, Icon, Item, Menu } from "./ui";

export { LIMITS, contextOf, tone };

export interface ComposerProps {
  seed?: { text: string }; // text to put in the box, added after what is already typed
  onSeeded?: () => void;
  draft?: string; // what is typed is kept under this name; left out (a private chat): nowhere
  placeholder: string;
  running: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onType?: () => void; // the first key of a message
  model: PickerProps;
  limit: string;
  onLimit: (v: string) => void;
  stats?: HudStats | null;
  onFresh?: () => void;
  lead?: React.ReactNode;
  ask?: { id: string; questions: Question[]; onAnswer: (answers: Record<string, string> | null) => void }; // null skips
}

const STOP = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <rect x="1.5" y="1.5" width="11" height="11" rx="2.5" />
  </svg>
);

function Asking({ ask, onStop }: { ask: NonNullable<ComposerProps["ask"]>; onStop: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const a = useAnswers(ask.questions, ask.onAnswer, () => area.current?.focus());
  useEffect(() => area.current?.focus(), []);
  return (
    <div className="box asking" style={GLASS}>
      <QuestionPanel list={ask.questions} index={a.index} picked={a.picked} custom={!!a.text.trim()} onPick={a.pick} onSkip={() => ask.onAnswer(null)} />
      <textarea
        ref={area}
        rows={1}
        value={a.text}
        maxLength={4000}
        placeholder={tr("Type your own answer")}
        aria-label={tr("Your own answer")}
        onChange={(e) => a.type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") return (e.preventDefault(), onStop());
          if (e.key !== "Enter" || e.defaultPrevented || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!e.repeat) a.next();
        }}
      />
      <div className="ctl">
        <button type="button" className="ic send stop" aria-label={tr("Stop")} onClick={onStop}>
          {STOP}
        </button>
        <span className="sp" />
        {a.index > 0 && (
          <button type="button" className="b" onClick={a.back}>
            {tr("Previous")}
          </button>
        )}
        <button type="button" className="b p" disabled={!a.ready} onClick={a.next}>
          {a.last ? tr("Submit") : tr("Next")}
        </button>
      </div>
    </div>
  );
}

// Questions take over the chat bar; what you were typing stays and comes back after.
export function Composer(p: ComposerProps) {
  // Answered or skipped: the chat bar comes back and takes the keys.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !p.ask) focusComposer();
    asked.current = !!p.ask;
  }, [p.ask]);
  return (
    <>
      {p.ask && <Asking key={p.ask.id} ask={p.ask} onStop={p.onStop} />}
      <div hidden={!!p.ask}>
        <Bar {...p} />
      </div>
    </>
  );
}

function Bar({ placeholder, running, onSend, onStop, onType, model, limit, onLimit, stats, onFresh, lead, seed, onSeeded, draft }: ComposerProps) {
  const [text, setText] = useState("");
  const typed = useRef(false); // before that, "" only means that the draft is not read yet
  const kept = useRef(draft);
  useEffect(() => {
    if (kept.current && kept.current !== draft) saveDraft(kept.current, ""); // this text went private
    kept.current = draft;
    const old = readDraft(draft);
    if (old) setText((t) => t || old);
  }, [draft]);
  useEffect(() => {
    typed.current ||= !!text;
    if (typed.current) saveDraft(draft, text);
  }, [draft, text]);
  const area = useRef<HTMLTextAreaElement>(null);
  const seeded = useRef<{ text: string }>(undefined);
  useEffect(() => {
    if (!seed || seeded.current === seed) return;
    seeded.current = seed;
    setText((t) => (t ? `${t}\n\n${seed.text}` : seed.text));
    area.current?.focus();
    onSeeded?.();
  }, [seed, onSeeded]);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "";
    if (text) el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);
  const send = () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    if (!awakeCommand(t)) onSend(t);
  };
  const { size, used } = contextOf(stats, limit);
  return (
    <div className="box" style={GLASS}>
      <textarea
        ref={area}
        rows={1}
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => {
          if (!text && e.target.value) onType?.();
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.defaultPrevented && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          } else if (e.key === "Escape" && running) {
            e.preventDefault();
            onStop();
          }
        }}
      />
      <div className="ctl">
        {lead}
        <ModelPicker {...model} text={text.trim()} />
        <span className="sp" />
        {text.length > 2000 && <small className="count num">{text.length.toLocaleString()}</small>}
        {used !== null && stats && (
          <Menu
            className="chip cx"
            style={{ "--cc": tone(used) } as React.CSSProperties}
            label={tr("Context {n}% full", { n: used })}
            face={
              <>
                <svg width="16" height="16" viewBox="0 0 16 16" style={{ strokeWidth: 2.5 }} aria-hidden="true">
                  <g transform="rotate(-90 8 8)">
                    <circle cx="8" cy="8" r="6" stroke="var(--track)" />
                    <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${used} 100`} strokeLinecap="butt" />
                  </g>
                </svg>
                {used}%
              </>
            }
          >
            {(close) => (
              <>
                <div style={{ padding: "6px 10px 4px", fontSize: 14 }}>
                  <div className="l">
                    <span>{tr("Context")}</span>
                    <b>{tr("{n} of {total}", { n: fmtTokens(stats.contextTokens!), total: fmtTokens(size!) })}</b>
                  </div>
                  <div className="bar" style={{ "--bc": tone(used) } as React.CSSProperties}>
                    <i style={{ width: `${used}%` }} />
                  </div>
                </div>
                <span className="lab">{tr("Auto-compact")}</span>
                {LIMITS.map(([id, label]) => (
                  <Item key={id} on={id === limit} onClick={() => onLimit(id)}>
                    {tr(label)}
                  </Item>
                ))}
                {onFresh && (
                  <>
                    <hr />
                    <Item icon="edit" disabled={running} onClick={() => (onFresh(), close())}>
                      {tr("New topic")}
                    </Item>
                  </>
                )}
              </>
            )}
          </Menu>
        )}
        {running && (
          <button type="button" className="ic send stop" aria-label={tr("Stop")} onClick={onStop}>
            {STOP}
          </button>
        )}
        {(!running || text.trim()) && (
          <button type="button" className="ic send" aria-label={tr("Send")} disabled={!text.trim()} onClick={send}>
            <Icon n="up" size={19} />
          </button>
        )}
      </div>
    </div>
  );
}
