"use client";

import React, { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Limits } from "@/lib/claude-stream";
import type { ConnectorsResponse } from "@/lib/connector-types";
import { fieldProblem } from "@/lib/ui-u2";
import { pct, resetIn } from "@/lib/hud";
import { isCustomId } from "@/lib/connector-types";
import { CONNECTORS, type ConnectorId } from "@/lib/personal";
import { locale, tr, trn } from "@/lib/i18n";
import { tone } from "./picker";

const PATHS = {
  down: "m6 9 6 6 6-6",
  right: "m9 6 6 6-6 6",
  refresh: "M19.500 12a7.500 7.500 0 1 1-2.200-5.300L20 9.300M20 4.500v4.800h-4.800",
  plus: "M12 5v14M5 12h14",
  phone: "M8 3h8a1.500 1.500 0 0 1 1.500 1.500v15A1.500 1.500 0 0 1 16 21H8a1.500 1.500 0 0 1-1.500-1.500v-15A1.500 1.500 0 0 1 8 3zM10.500 18h3",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400",
  moon: "M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z",
  warn: "M12 4 2.800 19.500h18.400zM12 10v4.500M12 17h.01",
  undo: "M9 6 4.500 10.500 9 15M5 10.500h9a5 5 0 0 1 0 10h-3",
  swap: "M7 4 3.500 7.500 7 11M4 7.500h16M17 13l3.500 3.500L17 20M20 16.500H4",
  dots: "M5.500 12h.01M12 12h.01M18.500 12h.01",
  pin: "M9 3h6l-1 7 4 4H6l4-4zM12 14v7",
  find: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  back: "M14 6l-6 6 6 6",
  file: "M6 3h8l5 5v13H6zM14 3v5h5",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  edit: "M4 20l1-4L16 5l3 3L8 19z",
  ok: "m5 12.500 4.500 4.500L19 7.500",
  x: "M7 7l10 10M17 7 7 17",
  up: "M12 19V5M6 11l6-6 6 6",
  all: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 20.500c1-4 4-5.500 8-5.500s7 1.500 8 5.500",
  eye: "M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2.200-.6-1.500.3-2.800 2-2.800H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10zM7.500 11h.01M10 7.500h.01M14.500 7.500h.01",
  bot: "M5 9a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM9.500 10.500v3M14.500 10.500v3",
  spark: "M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  panel: "M4 5h16v14H4zM14.500 5v14",
  read: "M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14",
  menu: "M4 8h16M4 16h11",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  star: "m12 3.500 2.600 5.400 5.900.8-4.300 4.100 1.100 5.900-5.300-2.900-5.300 2.900 1.100-5.900-4.300-4.100 5.900-.8z",
  route: "M4 12h4.500l5-6H20M8.500 12l5 6H20M17 3l3 3-3 3M17 15l3 3-3 3",
  open: "M6 11h12v9H6zM9 11V7.500a3.500 3.500 0 0 1 6.800-1.200",
  chat: "M4 5h16v11H10l-5 4v-4H4z",
  out: "m8 16 9-9M9.500 7H17v7.500",
  usage: "M12 4a8 8 0 1 0 8 8M12 8.500a3.500 3.500 0 1 0 3.500 3.500",
  ask: "M9 9.300a3 3 0 1 1 4.300 2.700c-.9.45-1.300 1-1.300 2M12 17.500h.01",
  shield: "M12 3.500 5 6v5.500c0 4.300 2.900 7.300 7 9 4.100-1.700 7-4.700 7-9V6z",
  gear: "M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-2.8 1.2v.1a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.9l.1-.1a1.7 1.7 0 0 0-1.2-2.8H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.9-2.8l.1.1a1.7 1.7 0 0 0 2.8-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.9l-.1.1a1.7 1.7 0 0 0 1.2 2.8h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
} as const;
// Names the app gave itself are saved in English; what someone typed stays as it is.
const OWN_NAMES = ["New chat", "Group", "Main chat", "New bot", "New project", "This Mac", "Main", "Unknown app"];
export const named = (name: string) => (OWN_NAMES.includes(name) ? tr(name) : name);

export type IconName = keyof typeof PATHS;
const Svg = ({ d, size, w }: { d: string; size: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={w ? { strokeWidth: w } : undefined}>
    <path d={d} />
  </svg>
);
export const Icon = ({ n, size = 18 }: { n: IconName; size?: number }) => <Svg d={PATHS[n]} size={size} w={n === "dots" ? 3 : undefined} />;

export const COLORS = ["#2563EB", "#0B7A75", "#B4470F", "#7A3FD0", "#B8296B", "#2F7A2B"];
const PROJECT: Record<string, string> = {
  book: "M4 5.500A2.500 2.500 0 0 1 6.500 3H20v15H6.500A2.500 2.500 0 0 0 4 20.500zM4 20.500A.5.5 0 0 0 4.500 21H20v-3",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400",
  bolt: "M13 2.500 5 13.500h6l-1 8 8-11h-6z",
  heart: "M12 20S3.500 15 3.500 9A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8.500 2c0 6-8.500 11-8.500 11z",
  home: "M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z",
  star: "m12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3.100L6.400 20l1.200-6.200L3 9.500l6.300-.8z",
  code: "m8 7-5 5 5 5M16 7l5 5-5 5",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18z",
  cube: "m12 3 8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9",
  flask: "M9 3h6M10 3v6L4.500 19.500h15L14 9V3",
  music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM20 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z",
  chat: "M4 5h16v11H10l-5 4v-4H4z",
};
export const ProjectIcon = ({ p, size = 28 }: { p: { icon: string; color: number }; size?: number }) => (
  <span className="pi" style={{ "--c": COLORS[p.color], "--z": `${size}px` } as React.CSSProperties}>
    <Svg d={PROJECT[p.icon] ?? PROJECT.star} size={24} />
  </span>
);

export const Logo = ({ id }: { id: ConnectorId | "claude" }) => (
  <span className={`lg${isCustomId(id) ? " own" : ""}`} aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {isCustomId(id) ? <Icon n="plug" /> : <img alt="" src={`/assets/logos/${id}.svg`} />}
  </span>
);
// Logos in their own colours, and programs that share the logo of their provider. All others are one colour and take the text colour.
const COLORED: Record<string, string> = { claude: "claude", google: "gemini", gemini: "gemini", deepseek: "deepseek" };
const SAME: Record<string, string> = { codex: "openai", "codex-cli": "openai", "opencode-cli": "opencode", ollama: "ollama-cloud" };
export const ProviderLogo = ({ id }: { id: string }) => (
  <span className="lg" aria-hidden="true">
    {COLORED[id] ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img alt="" src={`/assets/logos/${COLORED[id]}.svg`} />
    ) : (
      <i className="mono" style={{ "--m": `url(/assets/providers/${SAME[id] ?? id}.svg)` } as React.CSSProperties} />
    )}
  </span>
);
export const Meter = ({ label, value, part, color, note }: { label: React.ReactNode; value: string; part: number; color: string; note?: string }) => (
  <div className="mt">
    <div className="l">
      <span>{label}</span>
      <b>{value}</b>
    </div>
    <div className="bar" style={{ "--bc": color } as React.CSSProperties}>
      <i style={{ width: `${part * 100}%` }} />
    </div>
    {note && <small className="num">{note}</small>}
  </div>
);
// The two limits of the Claude plan: in the popover of the ring and in Settings.
export function PlanLimits({ limits }: { limits: Limits | null }) {
  const rows = ([[tr("5-hour"), limits?.fiveHour], [tr("Weekly"), limits?.sevenDay]] as const).flatMap(([l, w]) => (w ? [{ l, left: Math.max(0, 1 - w.utilization), at: w.resetsAt }] : []));
  if (!rows.length) return <small>{tr("Shown after your first message")}</small>;
  return rows.map((r) => <Meter key={r.l} label={r.l} value={tr("{n} left", { n: pct(r.left) })} part={r.left} color={tone(100 - r.left * 100)} note={r.at ? resetIn(r.at) : undefined} />);
}
export const connectorName = (id: ConnectorId) => CONNECTORS.find((c) => c.id === id)?.name ?? own?.connectors.find((c) => c.id === id)?.name ?? tr("Own connector");

// the owner' own servers, for every place that shows a connector: one copy, filled by /api/connectors.
let own: ConnectorsResponse | null = null;
const watchers = new Set<() => void>();
export function setOwnConnectors({ connectors, local }: ConnectorsResponse) {
  own = { connectors, local };
  watchers.forEach((f) => f());
}
export async function loadOwnConnectors() {
  const res = await fetch("/api/connectors");
  if (!res.ok) throw new Error();
  setOwnConnectors(await res.json());
}
const watch = (f: () => void) => (watchers.add(f), () => void watchers.delete(f));
export function useOwnConnectors() {
  const value = useSyncExternalStore(watch, () => own, () => null);
  useEffect(() => {
    if (!own) loadOwnConnectors().catch(() => {});
  }, []);
  return value;
}

// The CSS build keeps only the -webkit- name, which Chrome ignores.
export const GLASS: React.CSSProperties = { backdropFilter: "blur(20px) saturate(1.8)" };

const LEAVE_MS = 150; // as long as .pop fades out in personal.css
const FOCUSABLE = "button:not(:disabled),input:not(:disabled),a[href]";
const root = () => document.querySelector(".oh2") ?? document.body;

// A button with a small layer. The layer hangs on the app root, so no scroll box or blur can clip it.
export function Menu({
  label,
  className,
  style,
  face,
  width = 264,
  onOpen,
  onEscape,
  children,
}: {
  label?: string;
  className?: string;
  style?: React.CSSProperties;
  face: React.ReactNode;
  width?: number;
  onOpen?: () => void;
  onEscape?: () => void;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [there, setThere] = useState(false); // stays a moment longer than `open`, to fade out
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const show = () => {
    onOpen?.();
    setThere(true);
    setOpen(true);
  };
  const close = () => {
    if (box.current?.contains(document.activeElement)) btn.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  const escape = useRef(onEscape);
  escape.current = onEscape;
  useEffect(() => {
    if (open || !there) return;
    const t = setTimeout(() => setThere(false), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : LEAVE_MS);
    return () => clearTimeout(t);
  }, [open, there]);
  useLayoutEffect(() => {
    if (!open || !btn.current || !box.current) return;
    const at = btn.current.getBoundingClientRect(); // sideways it stays: the button grows when its label does
    const place = () => {
      const r = btn.current!.getBoundingClientRect();
      const b = box.current!;
      const w = b.offsetWidth;
      const h = b.offsetHeight;
      const mid = at.left + at.width / 2;
      const x = Math.max(8, Math.min(innerWidth - w - 8, mid < innerWidth / 2 ? at.left : mid > (innerWidth * 2) / 3 ? at.right - w : mid - w / 2));
      const below = r.bottom + 8 + h < innerHeight - 8;
      b.style.left = `${x}px`;
      b.style.top = `${below ? r.bottom + 8 : Math.max(8, r.top - h - 8)}px`;
      b.style.transformOrigin = `${mid - x}px ${below ? 0 : 100}%`;
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(box.current);
    ((matchMedia("(hover:hover)").matches ? box.current.querySelector<HTMLElement>("[data-first]") : null) ?? box.current.querySelector<HTMLElement>(FOCUSABLE))?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        escape.current?.();
        setOpen(false);
        btn.current?.focus({ preventScroll: true });
      } else if (e.key === "Tab") {
        const l = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
        if (!l.length || (!e.shiftKey && document.activeElement === l.at(-1)) || (e.shiftKey && document.activeElement === l[0])) {
          setOpen(false);
          btn.current?.focus({ preventScroll: true });
        }
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (e.target as HTMLInputElement).type !== "range") {
        const l = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
        if (!l.length) return;
        const i = l.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        l[i < 0 ? (e.key === "ArrowDown" ? 0 : l.length - 1) : (i + (e.key === "ArrowDown" ? 1 : -1) + l.length) % l.length]?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", place); // also when a phone keyboard slides in
    return () => {
      watch.disconnect();
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={className}
        style={style}
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (!open && e.key === "ArrowDown") {
            e.preventDefault();
            show();
          }
        }}
      >
        {face}
      </button>
      {there &&
        createPortal(
          <div ref={box} className={`pop fix${open ? " open" : ""}`} inert={!open} role="group" aria-label={label} style={{ width }}>
            {children(close)}
          </div>,
          btn.current?.closest("dialog") ?? root() // a dialog lies above everything outside it
        )}
    </>
  );
}

export function Item({ icon, pre, children, on, bad, disabled, onClick }: { icon?: IconName; pre?: React.ReactNode; children: React.ReactNode; on?: boolean; bad?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`row${bad ? " bad" : ""}`} disabled={disabled} aria-pressed={on} onClick={onClick}>
      {icon ? <Icon n={icon} /> : pre}
      <span className="t">{children}</span>
      {on && (
        <span style={{ color: "var(--act)" }}>
          <Icon n="ok" size={16} />
        </span>
      )}
    </button>
  );
}

export function Seg<T extends string>({ options, value, onChange, label, disabled }: { options: [T, string][]; value: T; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  const at = options.findIndex(([id]) => id === value);
  return (
    <div className="seg" role="group" aria-label={label} style={{ "--n": options.length, "--i": at } as React.CSSProperties}>
      {at >= 0 && <i aria-hidden="true" />}
      {options.map(([id, text]) => (
        <button key={id} type="button" disabled={disabled} aria-pressed={id === value} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export const Switch = ({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) => (
  <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />
);

// The rows of Settings: a heading, a card, and one line per setting.
export const Group = ({ title, extra, children }: { title?: string; extra?: React.ReactNode; children: React.ReactNode }) => (
  <section className="grp" aria-label={title}>
    {title && (
      <div className="grp-h">
        <h3>{title}</h3>
        {extra}
      </div>
    )}
    <div className="grp-b">{children}</div>
  </section>
);
export const Line = ({ name, sub, pre, children }: { name: React.ReactNode; sub?: React.ReactNode; pre?: React.ReactNode; children?: React.ReactNode }) => (
  <div className="set-r">
    {pre}
    <span className="g">
      <b>{name}</b>
      {sub && <small className="num">{sub}</small>}
    </span>
    {children}
  </div>
);
export const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a className="btn q out" href={href} target="_blank" rel="noreferrer">
    {children}
    <Icon n="out" size={14} />
  </a>
);

// Up and down walk through the buttons of a list.
export function arrowKeys(e: React.KeyboardEvent<HTMLElement>, list: HTMLElement | null = e.currentTarget) {
  if (e.defaultPrevented || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
  const l = [...(list?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
  const i = l.indexOf(document.activeElement as HTMLElement);
  const next = i < 0 ? l[0] : l[i + (e.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

// The browser's own validation text follows its language; this app has its own.
function formProblem(form: HTMLFormElement) {
  const fields = [...form.querySelectorAll<HTMLInputElement>("input,textarea,select")];
  for (const f of fields) f.removeAttribute("aria-invalid");
  const bad = fields.find((f) => !f.validity.valid || (f.required && !f.value.trim()));
  if (!bad) return null;
  bad.setAttribute("aria-invalid", "true");
  bad.focus();
  return fieldProblem(bad.closest("label")?.firstChild?.textContent ?? bad.getAttribute("aria-label"), bad.value);
}

// Form or question in the middle. `run` returns an error text to stay open.
export function Dialog({ title, ok, bad, onClose, run, children }: { title: string; ok?: string; bad?: boolean; onClose: () => void; run?: (f: FormData) => Promise<string | null>; children?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => back?.focus?.();
  }, []);
  return createPortal(
    <dialog ref={ref} aria-labelledby={id} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!run) return;
          const problem = formProblem(e.currentTarget);
          if (problem) return setErr(problem);
          setBusy(true);
          const error = await run(new FormData(e.currentTarget));
          setBusy(false);
          if (error) setErr(error);
          else ref.current?.close();
        }}
      >
        <h2 id={id}>{title}</h2>
        {children}
        {err && (
          <p className="err" role="alert">
            {err}
          </p>
        )}
        <div className="acts">
          <button type="button" className="btn q" onClick={() => ref.current?.close()}>
            {ok ? tr("Cancel") : tr("Close")}
          </button>
          {ok && (
            <button className={`btn${bad ? " bad" : ""}`} disabled={busy}>
              {ok}
            </button>
          )}
        </div>
      </form>
    </dialog>,
    root()
  );
}

export const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 2) return tr("Updated just now");
  if (m < 60) return tr("Updated {n} minutes ago", { n: m });
  const h = Math.round(m / 60);
  if (m < 1440) return trn(h, "Updated {n} hour ago", "Updated {n} hours ago");
  return tr("Updated {date}", { date: new Date(at).toLocaleDateString(locale(), { day: "numeric", month: "short" }) });
};
