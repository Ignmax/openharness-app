import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import type { CatalogEntry } from "@/lib/connector-catalog";
import type { ChangeResponse, ConnectorRequest, ConnectorView } from "@/lib/connector-types";
import type { Bot, BuiltinConnector, ConnectorId } from "@/lib/personal";
import { mark, tr } from "@/lib/i18n";
import { BotPic } from "./BotPic";
import { Icon, setOwnConnectors, type IconName } from "./ui";

export async function post<T>(body: ConnectorRequest, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/connectors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || tr("Something went wrong. Try again."));
  return data as T;
}
export type Change = Extract<ConnectorRequest, { action: "add" | "save" | "test" | "delete" }>;
export const errorText = (e: unknown) => (e instanceof TypeError ? tr("OpenHarness cannot be reached.") : (e as Error).message);
export async function change(body: Change): Promise<{ data: ChangeResponse | null; error: string | null }> {
  try {
    const data = await post<ChangeResponse>(body);
    setOwnConnectors(data);
    return { data, error: null };
  } catch (e) {
    return { data: null, error: errorText(e) };
  }
}

export const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);
// "Bearer {api_key}" wants only the key from the owner; a pasted token without its scheme gets "Bearer".
export function headerValue(name: string, template: string, typed: string) {
  const v = typed.trim();
  const parts = template.split(/\{[^{}]*\}/);
  if (v && parts.length === 2 && !v.startsWith(parts[0])) return parts[0] + v + parts[1];
  if (v && !template && /^authorization$/i.test(name) && !v.includes(" ")) return `Bearer ${v}`;
  return v;
}

export interface Status {
  text: string;
  tone: "" | "on" | "warn" | "bad";
  icon: IconName | "warn";
  why?: string;
}
// The server has no flag for a refused key or a wanted sign-in, only its sentences.
export function statusOf(s: ConnectorView): Status {
  if (!s.enabled) return { text: mark("Turned off"), tone: "", icon: "x" };
  if (!s.lastTest) return { text: mark("Not checked"), tone: "", icon: "ask" };
  if (s.lastTest.ok) return { text: mark("Connected"), tone: "on", icon: "ok" };
  const said = s.lastTest.error || mark("The app could not be reached."); // saved in English
  const why = tr(said);
  if (/refused this key/.test(said)) return { text: mark("Needs a new key"), tone: "warn", icon: "warn", why };
  if (/wants a sign-in/.test(said)) return { text: mark("Needs a sign-in"), tone: "warn", icon: "warn", why };
  return { text: mark("Not working"), tone: "bad", icon: "warn", why };
}
export const StatusMark = ({ s }: { s: Status }) => (
  <span className={`cn-st ${s.tone}`}>
    <Icon n={s.icon} size={14} />
    {tr(s.text)}
  </span>
);
export const Busy = ({ text }: { text: string }) => (
  <span className="cn-st busy">
    <Icon n="refresh" size={14} />
    {text}
  </span>
);
// The check that draws itself when a connector starts to work.
export const Drawn = () => (
  <span className="cn-done" aria-hidden="true">
    <svg width={18} height={18} viewBox="0 0 24 24">
      <motion.path d="m5 12.500 4.500 4.500L19 7.500" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1] }} />
    </svg>
  </span>
);

export function ConLogo({ entry, builtin, name, big }: { entry?: CatalogEntry; builtin?: BuiltinConnector; name: string; big?: boolean }) {
  return (
    <span className={`cn-logo${big ? " big" : ""}`} aria-hidden="true">
      {builtin ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" src={`/assets/logos/${builtin}.svg`} />
      ) : entry?.logo ? (
        <i style={{ "--m": `url(/assets/connectors/${entry.logo}.svg)` } as React.CSSProperties} />
      ) : (
        <b>{(name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase()}</b>
      )}
    </span>
  );
}

const SHOWN = 3;
export const BotRow = ({ bots }: { bots: Bot[] }) =>
  bots.length > 0 && (
    <span className="cn-av">
      <span className="sr">{tr("Used by {names}", { names: bots.map((b) => b.name).join(", ") })}</span>
      <span aria-hidden="true">
        {bots.slice(0, SHOWN).map((b) => (
          <BotPic key={b.id} bot={b} size={20} />
        ))}
        {bots.length > SHOWN && <small className="num">+{bots.length - SHOWN}</small>}
      </span>
    </span>
  );

export function BotChecks({ id, name, bots, disabled, onToggle }: { id: ConnectorId; name: string; bots: Bot[]; disabled: boolean; onToggle: (b: Bot) => void }) {
  return (
    <div className="cn-bots" role="group" aria-label={tr("Bots that may use {name}", { name })}>
      {bots.map((b) => {
        const on = b.connectors.includes(id);
        return (
          <button key={b.id} type="button" role="checkbox" aria-checked={on} className="cn-bot" disabled={disabled} onClick={() => onToggle(b)}>
            <BotPic bot={b} size={26} />
            <span className="t">{b.name}</span>
            <span className="cn-chk" aria-hidden="true">
              {on && <Icon n="ok" size={13} />}
            </span>
          </button>
        );
      })}
      {!bots.length && <p className="cn-p">{tr("You have no bots yet.")}</p>}
    </div>
  );
}

export const Back = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" className="cn-back" onClick={onClick}>
    <Icon n="back" size={16} />
    {label}
  </button>
);
export const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className="cn-fact">
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
export const Examples = ({ list }: { list: string[] }) => (
  <section className="cn-sec">
    <h3>{tr("Try asking")}</h3>
    <ul className="cn-ask">
      {list.map((q) => (
        <li key={q}>{tr(q)}</li>
      ))}
    </ul>
  </section>
);

export function useOnline() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const set = () => setOn(navigator.onLine);
    set();
    addEventListener("online", set);
    addEventListener("offline", set);
    return () => (removeEventListener("online", set), removeEventListener("offline", set));
  }, []);
  return on;
}

// Escape goes one step back in this page. Without this it would close all of Settings.
export function useEscape(back: () => void) {
  const now = useRef(back);
  now.current = back;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelectorAll("dialog[open]").length > 1) return;
      e.preventDefault();
      now.current();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
}
