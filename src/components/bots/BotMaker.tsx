"use client";

import React, { useEffect, useRef, useState } from "react";
import { OwnColor } from "../personal/ColorPicker";
import { Icon, Seg, Switch } from "../personal/ui";
import { BotArt } from "./BotArt";
import { ownColors } from "./own-colors";
import { solid } from "./gloss";
import { COLORS, COLOR_NAMES, EYE_NAMES, FUR, GLASS, SHAPE_NAMES, palette, type BotColor, type BotEyes, type BotLook, type BotStyle, type FurShape, type GlassShape } from "./shapes";
import { mark, tr } from "@/lib/i18n";

const COLOR_LIST = Object.keys(COLOR_NAMES) as BotColor[];
const EYE_LIST = Object.keys(EYE_NAMES) as BotEyes[];
const DUOS: { name: string; color: BotColor; color2: BotColor }[] = [
  { name: mark("Ocean"), color: "blue", color2: "green" },
  { name: mark("Sunset"), color: "orange", color2: "pink" },
  { name: mark("Berry"), color: "purple", color2: "pink" },
  { name: mark("Mint"), color: "green", color2: "yellow" },
  { name: mark("Twilight"), color: "blue", color2: "purple" },
  { name: mark("Peach"), color: "yellow", color2: "pink" },
];
const TABS = { shape: mark("Shape"), style: mark("Material"), color: mark("Color"), eyes: mark("Eyes") } as const;
type Tab = keyof typeof TABS;
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const swatch = (c: BotColor) => ({ background: `linear-gradient(${COLORS[c].slice(0, 3).join()})` });
const half = (a: string, b: string) => ({ background: `linear-gradient(90deg,${palette(a)[1]} 50%,${palette(b)[1]} 50%)` });
const same = (a: BotLook, b: BotLook) => (Object.keys({ ...a, ...b }) as (keyof BotLook)[]).every((k) => a[k] === b[k]);

// The bot stays in view with one choice at a time under it. Every choice is a picture of this very bot.
export function BotMaker({ value, onChange, stage }: { value: BotLook; onChange: (look: BotLook) => void; stage: React.ReactNode }) {
  const [tab, setTab] = useState<Tab>("shape");
  const last = useRef<Partial<Record<BotStyle, string>>>({});
  const paws = useRef(true); // what the owner chose for fur, while he looks at glossy
  const color2 = useRef(value.color2); // the second colour, while he looks at one
  const [note, setNote] = useState("");
  const [past, setPast] = useState<BotLook[]>([]);
  const at = useRef(0);
  const [mine, setMine] = useState<string[]>([]);
  useEffect(() => setMine(ownColors()), []);
  // A colour counts as used when the owner stops dragging.
  useEffect(() => {
    if (!past.length) return;
    const t = setTimeout(() => setMine(ownColors([value.color, value.color2])), 700);
    return () => clearTimeout(t);
  }, [value.color, value.color2, past.length]);

  const put = (next: BotLook) => {
    if (!next.color2) delete next.color2;
    if (same(next, value)) return;
    // Dragging through a colour is one step back, not fifty.
    if (Date.now() - at.current > 600) setPast((l) => [...l.slice(-19), value]);
    at.current = Date.now();
    setNote("");
    onChange(next);
  };
  const set = (p: Partial<BotLook>) => put({ ...value, ...p });
  const undo = () => {
    at.current = 0;
    setNote("");
    onChange(past.at(-1)!);
    setPast((l) => l.slice(0, -1));
  };
  const inStyle = (style: BotStyle): BotLook => {
    const names = SHAPE_NAMES[style];
    const shape = value.shape in names ? value.shape : (last.current[style] ?? "bean");
    return { ...value, style, shape, hands: style === "fur" && (value.style === "fur" ? value.hands : paws.current) };
  };
  const setStyle = (style: BotStyle) => {
    if (style === value.style) return;
    last.current[value.style] = value.shape;
    if (value.style === "fur") paws.current = value.hands;
    const next = inStyle(style);
    put(next);
    if (next.shape !== value.shape) {
      const names = { shape: tr((SHAPE_NAMES[value.style] as Record<string, string>)[value.shape]), other: tr((SHAPE_NAMES[style] as Record<string, string>)[next.shape]) };
      setNote(style === "glass" ? tr("{shape} has no glossy version, so this is {other}.", names) : tr("{shape} has no furry version, so this is {other}.", names));
    }
  };
  const surprise = () => {
    at.current = 0;
    const style = pick<BotStyle>(["glass", "fur"]);
    const duo = Math.random() < 0.5 ? pick(DUOS) : null;
    put({ style, shape: pick(Object.keys(SHAPE_NAMES[style])), color: duo?.color ?? pick(COLOR_LIST), color2: duo?.color2, eyes: pick(EYE_LIST), hands: style === "fur" });
  };
  const two = (on: boolean) => {
    if (on === !!value.color2) return;
    if (!on) color2.current = value.color2;
    set({ color2: on ? (color2.current ?? DUOS.find((d) => d.color === value.color)?.color2 ?? "pink") : undefined });
  };
  const hex = (c: string) => solid(c).toLowerCase();
  const plain = { ...value, hands: false };
  const face = value.style === "fur" ? FUR[value.shape as FurShape].face : GLASS[value.shape as GlassShape].face;

  return (
    <div className="bm">
      <div className="bm-top">
        <div className="bm-stage">
          {stage}
          <button type="button" className="ic s bm-new" aria-label={tr("Surprise me")} title={tr("Surprise me")} onClick={surprise}><Icon n="spark" size={17} /></button>
          <button type="button" className="ic s bm-undo" aria-label={tr("Undo")} title={tr("Undo")} disabled={!past.length} onClick={undo}><Icon n="undo" size={17} /></button>
        </div>
        <Seg label={tr("Part of the bot")} options={(Object.keys(TABS) as Tab[]).map((t) => [t, tr(TABS[t])])} value={tab} onChange={setTab} />
      </div>
      <div className="bm-body" key={tab}>
        {tab === "shape" && (
          <div className="bm-grid" role="group" aria-label={tr("Shape")}>
            {Object.entries(SHAPE_NAMES[value.style]).map(([shape, name]) => (
              <button key={value.style + shape} type="button" className="bm-card" aria-label={tr(name)} aria-pressed={value.shape === shape} onClick={() => set({ shape })}>
                <BotArt look={{ ...plain, shape }} size={64} />
              </button>
            ))}
          </div>
        )}
        {tab === "style" && (
          <>
            <div className="bm-grid two" role="group" aria-label={tr("Material")}>
              {(["glass", "fur"] as const).map((style) => (
                <button key={style} type="button" className="bm-card" aria-label={style === "glass" ? tr("Glossy") : tr("Furry")} aria-pressed={value.style === style} onClick={() => setStyle(style)}>
                  <BotArt look={{ ...inStyle(style), hands: false }} size={104} />
                </button>
              ))}
            </div>
            {value.style === "fur" && (
              <div className="bm-line">
                <span>{tr("Paws on the chat bar")}</span>
                <Switch on={value.hands} label={tr("Paws on the chat bar")} onChange={(hands) => set({ hands })} />
              </div>
            )}
          </>
        )}
        {tab === "color" && (
          <>
            <Seg label={tr("Number of colors")} options={[["1", tr("1 color")], ["2", tr("2 colors")]]} value={value.color2 ? "2" : "1"} onChange={(n) => two(n === "2")} />
            {value.color2 ? (
              <>
                <div className="bm-ab swatches">
                  <OwnColor label={tr("First color")} value={hex(value.color)} own onChange={(color) => set({ color })} />
                  <button type="button" className="ic s" aria-label={tr("Swap the colors")} title={tr("Swap")} onClick={() => set({ color: value.color2, color2: value.color })}><Icon n="swap" size={17} /></button>
                  <OwnColor label={tr("Second color")} value={hex(value.color2)} own onChange={(c) => set({ color2: c })} />
                </div>
                <div className="swatches bm-dots" role="group" aria-label={tr("Color pairs")}>
                  {DUOS.map((d) => (
                    <button key={d.name} type="button" aria-label={tr(d.name)} title={tr(d.name)} aria-pressed={value.color === d.color && value.color2 === d.color2} style={half(d.color, d.color2)} onClick={() => set({ color: d.color, color2: d.color2 })} />
                  ))}
                </div>
              </>
            ) : (
              <div className="swatches bm-dots" role="group" aria-label={tr("Color")}>
                <OwnColor label={tr("Color")} value={hex(value.color)} own={value.color.startsWith("#")} onChange={(color) => set({ color })} />
                {COLOR_LIST.map((c) => <button key={c} type="button" aria-label={tr(COLOR_NAMES[c])} title={tr(COLOR_NAMES[c])} aria-pressed={value.color === c} style={swatch(c)} onClick={() => set({ color: c })} />)}
                {mine.map((c) => <button key={c} type="button" aria-label={tr("Own color {color}", { color: c })} title={c} aria-pressed={value.color === c} style={{ background: c }} onClick={() => set({ color: c })} />)}
              </div>
            )}
          </>
        )}
        {tab === "eyes" && (
          <div className="bm-grid four" role="group" aria-label={tr("Eyes")}>
            {EYE_LIST.map((eyes) => (
              <button key={eyes} type="button" className="bm-card bm-face" style={{ "--f": `${-face}%` } as React.CSSProperties} aria-label={tr(EYE_NAMES[eyes])} aria-pressed={value.eyes === eyes} onClick={() => set({ eyes })}>
                <BotArt look={{ ...plain, eyes }} size={132} />
              </button>
            ))}
          </div>
        )}
        {note && <p className="bm-note" role="status">{note}</p>}
      </div>
    </div>
  );
}
