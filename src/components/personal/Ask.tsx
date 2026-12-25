"use client";

// Approval card and question panel: layout and behaviour of T3 Code (MIT, see ASSETS_PROVENANCE.md), in the style of this app.
import React, { useEffect, useId, useRef, useState } from "react";
import type { Question } from "@/lib/questions";
import type { ActionCard } from "@/lib/action-cards";
import { diffLines, readable, whenText } from "@/lib/ui-u2";
import { mark, tr } from "@/lib/i18n";
import { optionKey } from "./picker";
import { Icon } from "./ui";

export type Decision = "allow" | "chat" | "deny";
const CHOICES: [Decision, string][] = [["allow", mark("Allow")], ["chat", mark("Allow in this chat")], ["deny", mark("Deny")]];

const digit = (e: KeyboardEvent) => (/^Digit[1-9]$/.test(e.code) ? Number(e.code[5]) : 0); // ⌥1 types another character, the key stays the same
const busy = (e: KeyboardEvent) => e.defaultPrevented || e.repeat || (e.target instanceof Element && e.target.closest("dialog,.pop") !== null);

function useKeys(on: (e: KeyboardEvent) => void) {
  const last = useRef(on);
  useEffect(() => {
    last.current = on;
  });
  useEffect(() => {
    const f = (e: KeyboardEvent) => last.current(e);
    window.addEventListener("keydown", f, true); // before the chat bar, which sends on Enter
    return () => window.removeEventListener("keydown", f, true);
  }, []);
}

export interface Ask {
  title: string;
  target?: string;
  command?: string;
  diff?: string[]; // lines that start with "+", "-" or a space
  card?: ActionCard; // the readable version of the request, when the server made one
}

export const focusComposer = () => document.querySelector<HTMLTextAreaElement>(".box:not(.asking) textarea")?.focus({ preventScroll: true });

// Only the first open card listens to the keys (`active`), so one press never answers two.
export function ApprovalCard({ ask, active = true, choices = ["allow", "deny"], onDecide }: { ask: Ask; active?: boolean; choices?: Decision[]; onDecide: (d: Decision) => void }) {
  const list = CHOICES.filter(([id]) => choices.includes(id));
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active && document.activeElement === document.body) card.current?.focus({ preventScroll: true }); // never away from what you are typing
  }, [active]);
  // The card goes once it has its answer: back to the chat bar, unless the next card has taken over.
  const answered = useRef(false);
  const decide = (d: Decision) => ((answered.current = true), onDecide(d));
  useEffect(
    () => () => {
      if (answered.current) window.setTimeout(() => document.activeElement === document.body && focusComposer(), 0);
    },
    [],
  );
  useKeys((e) => {
    if (!active || busy(e)) return;
    // With the card focused, a digit picks a button and Enter presses it: Enter alone never allows.
    if (!(e.metaKey || e.ctrlKey)) {
      if (e.altKey || !card.current?.contains(e.target as Node)) return;
      const b = card.current.querySelectorAll<HTMLButtonElement>(".ask-f button")[digit(e) - 1];
      if (b) (e.preventDefault(), b.focus());
      return;
    }
    const choice = e.key === "Enter" ? list[0] : list[digit(e) - 1];
    if (choice) (e.preventDefault(), decide(choice[0]));
  });
  const c = ask.card;
  const diff = c?.diff ? diffLines(c.diff.before, c.diff.after) : ask.diff;
  const path = c?.diff?.path ?? ask.target;
  const target = c?.rows.some((r) => r.value === path) ? undefined : path; // said once
  return (
    <div ref={card} tabIndex={-1} className="ask" role="group" aria-label={tr(ask.title)}>
      <div className="ask-h">
        <Icon n="shield" size={15} />
        <h3>{c?.title ? tr(c.title) : tr(ask.title)}</h3>
        {target && <span className="t">{target}</span>}
      </div>
      {c && (c.when || c.rows.length > 0) && (
        <dl className="ask-r">
          {c.when && (
            <>
              <dt>{tr("When")}</dt>
              <dd>{whenText(c.when)}</dd>
            </>
          )}
          {c.rows.map((r, i) => (
            <React.Fragment key={i}>
              <dt>{tr(r.label)}</dt>
              <dd>
                {r.label === "Command" ? (
                  <code className="ask-b" tabIndex={0}>
                    {r.value}
                  </code>
                ) : (
                  r.value
                )}
              </dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      {ask.command && !c?.rows.length && !c?.when && <code className="ask-b" tabIndex={0}>{readable(ask.command)}</code>}
      {diff && (
        <code className="ask-b df">
          {diff.map((l, i) => (
            <span key={i} className={l[0] === "+" ? "add" : l[0] === "-" ? "del" : undefined}>
              {l}
            </span>
          ))}
        </code>
      )}
      <div className="ask-f">
        {list.map(([id, label], i) => (
          <button key={id} type="button" className={`b${id === "allow" ? " p" : ""}`} onClick={(e) => e.detail < 2 && decide(id)}>
            {tr(label)}
            {active && <kbd className="km">{i ? `⌘${i + 1}` : "⌘↵"}</kbd>}
            {active && <kbd className="k1">{i + 1}</kbd>}
          </button>
        ))}
      </div>
    </div>
  );
}

// The answers to one set of questions: a picked option, or your own text from the chat bar.
export function useAnswers(list: Question[], onDone: (answers: Record<string, string>) => void, focus: () => void) {
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [own, setOwn] = useState<Record<number, string>>({});
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const q = list[index];
  const last = index === list.length - 1;
  const answer = (i: number) => own[i]?.trim() || (picked[i] ?? []).join(", ");
  const step = (to: number) => {
    clearTimeout(timer.current);
    setIndex(to);
    focus();
  };
  return {
    index,
    last,
    picked: picked[index] ?? [],
    text: own[index] ?? "",
    ready: !!answer(index),
    type(text: string) {
      clearTimeout(timer.current);
      setOwn((o) => ({ ...o, [index]: text }));
    },
    pick(label: string) {
      const now = picked[index] ?? [];
      setOwn((o) => ({ ...o, [index]: "" }));
      setPicked((p) => ({ ...p, [index]: q.multi ? (now.includes(label) ? now.filter((l) => l !== label) : [...now, label]) : [label] }));
      clearTimeout(timer.current);
      if (!q.multi && !last) timer.current = window.setTimeout(() => step(index + 1), 260); // long enough to see your choice
    },
    back: () => step(index - 1),
    next() {
      if (!answer(index)) return;
      if (last) onDone(Object.fromEntries(list.map((x, i) => [x.question, answer(i)])));
      else step(index + 1);
    },
  };
}

// Sits on top of the chat bar. Your own answer is typed in the chat bar itself, so `custom` switches the options off.
export function QuestionPanel({ list, index, picked, custom, onPick, onSkip }: { list: Question[]; index: number; picked: string[]; custom: boolean; onPick: (label: string) => void; onSkip?: () => void }) {
  const q = list[index];
  const id = useId();
  useKeys((e) => {
    if (busy(e)) return;
    const field = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement ? e.target : null;
    const o = q.options[optionKey(e, field && { own: !!field.closest(".asking"), value: field.value }) - 1];
    if (o) (e.preventDefault(), onPick(o.label));
  });
  return (
    <div className="qs">
      <div className="qs-h">
        <span className="t">{q.header}</span>
        {list.length > 1 && (
          <span className="num" aria-label={tr("Question {n} of {total}", { n: index + 1, total: list.length })}>
            {index + 1}/{list.length}
          </span>
        )}
        {onSkip && (
          <button type="button" className="ic" aria-label={tr("Skip these questions")} title={tr("Skip")} onClick={onSkip}>
            <Icon n="x" size={14} />
          </button>
        )}
      </div>
      <div className="qs-in" key={index}>
        <p id={id}>{q.question}</p>
        <div role="group" aria-labelledby={id}>
          {q.options.map((o, i) => {
            const on = !custom && picked.includes(o.label);
            return (
              <button key={o.label} type="button" className="qs-o" aria-pressed={on} onClick={() => onPick(o.label)}>
                <i className={q.multi ? "sq" : ""} aria-hidden="true">
                  {on && q.multi && <Icon n="ok" size={12} />}
                </i>
                <span>
                  <b>{o.label}</b>
                  {o.description && <small>{o.description}</small>}
                </span>
                {i < 9 && <kbd>⌘{i + 1}</kbd>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
