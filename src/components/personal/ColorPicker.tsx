"use client";

// Layout and behaviour of T3 Code's colour picker (MIT, see ASSETS_PROVENANCE.md), in the style of this app.
import React, { useEffect, useRef, useState } from "react";
import { fromRgb, hexToHsv, hsvToHex, parseHex, toRgb, type Hsv } from "@/lib/color";
import { tr } from "@/lib/i18n";
import { Icon, Menu } from "./ui";

const clamp = (n: number, max = 1) => Math.max(0, Math.min(max, n));

function Field({ label, value, parse, onPick }: { label: string; value: string; parse: (s: string) => string | null; onPick: (hex: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null); // only while typing
  return (
    <input
      className="in num"
      aria-label={label}
      spellCheck={false}
      autoComplete="off"
      value={draft ?? value}
      aria-invalid={draft !== null && !parse(draft)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setDraft(e.target.value);
        const hex = parse(e.target.value);
        if (hex) onPick(hex);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function Panel({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const sent = useRef(value.toLowerCase());
  const timer = useRef(0);
  const latest = useRef({ hsv, onChange });
  latest.current = { hsv, onChange };
  // The hue lives here: grey and black have none, so it would jump to red on the way.
  useEffect(() => {
    if (value.toLowerCase() === sent.current) return;
    sent.current = value.toLowerCase();
    setHsv(hexToHsv(value));
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const commit = (next: Hsv) => {
    clearTimeout(timer.current);
    timer.current = 0;
    sent.current = hsvToHex(next);
    latest.current.onChange(sent.current);
  };
  const pick = (patch: Partial<Hsv>, throttle = false) => {
    const next = { ...latest.current.hsv, ...patch };
    latest.current.hsv = next;
    setHsv(next);
    if (!throttle) return commit(next);
    if (!timer.current) timer.current = window.setTimeout(() => commit(latest.current.hsv), 16); // no requestAnimationFrame: a covered window never runs it
  };
  const at = (e: React.PointerEvent<HTMLDivElement>, throttle = false) => {
    const r = e.currentTarget.getBoundingClientRect();
    pick({ s: clamp((e.clientX - r.left) / r.width), v: 1 - clamp((e.clientY - r.top) / r.height) }, throttle);
  };
  const keys = (key: "s" | "v" | "h", max: number, small: number, big: number) => (e: React.KeyboardEvent) => {
    const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    const now = latest.current.hsv[key];
    const next = dir ? clamp(now + dir * (e.shiftKey ? big : small), max) : e.key === "Home" ? 0 : e.key === "End" ? max : null;
    if (next === null) return;
    e.preventDefault();
    pick({ [key]: next });
  };
  const hex = hsvToHex(hsv);
  const rgb = toRgb(hex);
  return (
    <div className="cp" style={{ "--h": hsv.h, "--c": hex } as React.CSSProperties}>
      <div className="cp-h">
        <b>{label}</b>
        <i />
      </div>
      <div
        className="cp-sv"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.querySelector("input")?.focus();
          at(e);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && at(e, true)}
        onPointerUp={() => timer.current && commit(latest.current.hsv)}
        onLostPointerCapture={() => timer.current && commit(latest.current.hsv)}
      >
        {(["s", "v"] as const).map((k) => (
          <input key={k} type="range" className="sr" min={0} max={100} value={Math.round(hsv[k] * 100)} aria-label={k === "s" ? tr("Saturation") : tr("Brightness")} aria-valuetext={`${Math.round(hsv[k] * 100)}%`} onChange={(e) => pick({ [k]: Number(e.target.value) / 100 })} onKeyDown={keys(k, 1, 0.02, 0.1)} />
        ))}
        <span style={{ transform: `translate(${hsv.s * 100}%,${(1 - hsv.v) * 100}%)` }}>
          <i />
        </span>
      </div>
      <input type="range" className="cp-hue" min={0} max={360} value={Math.round(hsv.h)} aria-label={tr("Hue")} aria-valuetext={tr("{n} degrees", { n: Math.round(hsv.h) })} onChange={(e) => pick({ h: Number(e.target.value) })} onKeyDown={keys("h", 360, 1, 10)} />
      <div className="cp-f">
        <label>
          HEX
          <Field label="Hex" value={hex.toUpperCase()} parse={parseHex} onPick={(h) => pick(hexToHsv(h))} />
        </label>
        {["R", "G", "B"].map((c, i) => (
          <label key={c}>
            {c}
            <Field label={[tr("Red"), tr("Green"), tr("Blue")][i]} value={String(rgb[i])} parse={(s) => (/^\d{1,3}$/.test(s.trim()) && Number(s) <= 255 ? fromRgb(rgb.map((n, j) => (j === i ? Number(s) : n))) : null)} onPick={(h) => pick(hexToHsv(h))} />
          </label>
        ))}
      </div>
    </div>
  );
}

// Any colour, as the first choice in a row of swatches: a rainbow ring with a plus.
export function OwnColor({ label, value, own, onChange }: { label: string; value: string; own: boolean; onChange: (hex: string) => void }) {
  const before = useRef(value);
  return (
    <Menu className={`cp-ring${own ? " on" : ""}`} width={288} label={own ? tr("{label}: own colour, {value}", { label, value }) : tr("{label}: own colour", { label })} style={{ "--own": own ? value : "var(--sheet)" } as React.CSSProperties} face={<Icon n="plus" size={14} />} onOpen={() => (before.current = value)} onEscape={() => own && onChange(before.current)}>
      {() => <Panel label={label} value={value} onChange={onChange} />}
    </Menu>
  );
}

// Escape puts the colour back that was there when the picker opened.
export function ColorPicker({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  const before = useRef(value);
  return (
    <span className="cp-t">
      <Field label={tr("{label}, hex", { label })} value={value.toUpperCase()} parse={parseHex} onPick={onChange} />
      <Menu className="cp-b" width={288} label={tr("{label} colour", { label })} style={{ background: value }} face={null} onOpen={() => (before.current = value)} onEscape={() => onChange(before.current)}>
        {() => <Panel label={label} value={value} onChange={onChange} />}
      </Menu>
    </span>
  );
}
