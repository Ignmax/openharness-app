"use client";

import React, { memo, useEffect, useId, useState } from "react";
import { COLORS, EYES, FUR, GLASS, lum, mix, palette, type BotLook, type BotState, type FurShape, type GlassShape } from "./shapes";
import { drawFur } from "./fur";
import { drawGloss, GLOSS_BOX, solid } from "./gloss";

type Props = {
  look: BotLook;
  size: number;
  state?: BotState;
  // Off when the row already shows its own question or access badge.
  badge?: boolean;
  // Paws over the edge of the chat bar.
  paws?: boolean;
  // A bot from before the bot maker keeps its own picture: body and paw.
  old?: { body: string; paw: string };
  // Leave empty when the name is next to the bot.
  label?: string;
};

// Standard single fur colours come from files; the rest is drawn once in the browser.
function useDrawn(key: string | null, draw: () => Promise<string>) {
  const [pic, setPic] = useState<{ key: string; src: string }>();
  useEffect(() => {
    if (!key) return;
    let on = true;
    const t = setTimeout(() => draw().then((src) => on && setPic({ key, src }), () => {}), pic ? 60 : 0);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [key]);
  return key ? pic?.src : undefined; // while a new colour is drawn the last picture stays
}
const furFile = (shape: FurShape | "hand", look: BotLook) => (look.color in COLORS && (!look.color2 || look.color2 === look.color) ? `/assets/bots/fur/${shape}-${look.color}.webp` : null);

export const BotArt = memo(function BotArt({ look, size, state = "rest", badge = true, paws = false, old, label }: Props) {
  const id = "gb" + useId().replace(/\W/g, "");
  const u = (s: string) => `url(#${id}${s})`;
  const fur = look.style === "fur";
  const furShape = (look.shape in FUR ? look.shape : "block") as FurShape;
  const glassShape = (look.shape in GLASS ? look.shape : "block") as GlassShape;
  const glass = GLASS[glassShape];
  const y = old ? 50 : fur ? FUR[furShape].face : glass.face;
  const [a, b, c] = palette(look.color, look.color2);
  const small = size < 40;
  const [w, h] = EYES[look.eyes].map((v) => Math.min(v * (small ? 1.2 : 1) * (fur ? 1 : 1.12), 21));
  const tint = `${look.color} ${look.color2 ?? ""}`;
  const file = old?.body ?? (fur ? furFile(furShape, look) : null);
  const drawnFur = useDrawn(fur && !file ? `${furShape} ${tint}` : null, () => drawFur(furShape, look.color, look.color2));
  const gloss = useDrawn(fur ? null : `${glassShape} ${tint}`, () => drawGloss(glassShape, look.color, look.color2));
  const pawFile = old?.paw ?? furFile("hand", look);
  const drawnPaw = useDrawn(paws && fur && !pawFile ? tint : null, () => drawFur("hand", look.color, look.color2));
  const paw = paws && fur ? (pawFile ?? drawnPaw) : undefined;
  const body = file ?? drawnFur;
  // White eyes, or dark ones on a light glossy body. Gloss has white shine of its own, so there an eye also gets an edge and a pupil.
  const pale = !fur && (lum(solid(look.color)) + lum(solid(look.color2 ?? look.color))) / 2 > 0.5;
  const ink = pale ? "#1c2230" : "#fff";
  const edge = fur || pale ? undefined : { stroke: mix(c, "#0a0a24", 0.5), strokeWidth: small ? 3 : 2.4, paintOrder: "stroke" };
  const line = (d: string, cls?: string) => (
    <g className={cls} fill="none" strokeLinecap="round">
      {edge && <path d={d} stroke={edge.stroke} strokeWidth="7" />}
      <path d={d} stroke={ink} strokeWidth="4.6" />
    </g>
  );
  const pupil = (x: number, cy: number, r: number) =>
    !fur && !(small && r < 3) && (
      <g className="gb-pupil">
        {!pale && <circle cx={x} cy={cy} r={r} fill="#12162b" />}
        <circle cx={x + r * 0.35} cy={cy - r * 0.4} r={r * 0.34} fill="#fff" />
      </g>
    );
  const arc = (x: number) => `M${x - 6} ${y + 2.5}Q${x} ${y - 6.5} ${x + 6} ${y + 2.5}`;
  const flat = (x: number) => `M${x - 4.5} ${y}H${x + 4.5}`;

  const open = (x: number) => {
    const white = pale ? ink : u("e");
    if (look.eyes === "smile") return line(arc(x));
    if (look.eyes === "line") return line(flat(x));
    if (look.eyes === "sleepy")
      return (
        <g transform={`rotate(${x < 50 ? -6 : 6} ${x} ${y})`}>
          <path d={`M${x - w / 2} ${y - h / 3}H${x + w / 2}A${w / 2} ${h} 0 0 1 ${x - w / 2} ${y - h / 3}Z`} fill={white} strokeLinejoin="round" {...edge} />
          {pupil(x, y + h * 0.1, h * 0.36)}
        </g>
      );
    return (
      <g transform={look.eyes === "tilted" ? `rotate(${x < 50 ? -16 : 16} ${x} ${y})` : undefined}>
        {fur && <rect x={x - w / 2} y={y - h / 2 + 1.4} width={w} height={h} rx={w / 2} fill={c} opacity=".32" />}
        <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={w / 2} fill={white} {...edge} />
        {pupil(x, y + h * 0.08, w * 0.31)}
      </g>
    );
  };
  const eye = (cls: string, x: number) => (
    <g className={`gb-eye ${cls}`}>
      <g className="gb-open">
        <g className="gb-lid">{open(x)}</g>
      </g>
      <g className="gb-round">
        <circle cx={x} cy={y} r="7.5" fill={pale ? ink : u("e")} {...edge} />
        {pupil(x, y, 3.2)}
      </g>
      {line(arc(x), "gb-smile")}
      {line(flat(x), "gb-shut")}
    </g>
  );

  const sign = (cls: string, fill: string, art: React.ReactNode) => (
    <g transform={`translate(78 77) scale(${small ? 1.42 : 1})`}>
      <g className={`gb-badge ${cls}`}>
        <circle className="gb-halo" r="16" fill={fill} />
        <circle r="19" fill="var(--gb-ring,#fff)" />
        <circle r="16" fill={fill} />
        {art}
      </g>
    </g>
  );

  return (
    <svg className="gb" data-state={state} data-small={small ? "" : undefined} width={size} height={size} viewBox="0 0 100 100" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <defs>
        <linearGradient id={id + "e"} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff" /><stop offset="1" stopColor="#eef1fb" /></linearGradient>
        <radialGradient id={id + "s"}><stop stopColor={fur ? c : solid(look.color2 ?? look.color)} stopOpacity=".4" /><stop offset="1" stopColor={c} stopOpacity="0" /></radialGradient>
        {!(fur ? body : gloss) && <linearGradient id={id + "b"} x1="0" y1="0" x2=".4" y2="1"><stop stopColor={a} /><stop offset=".5" stopColor={b} /><stop offset="1" stopColor={c} /></linearGradient>}
      </defs>
      <ellipse className="gb-floor" cx="50" cy="96" rx="36" ry="5" fill={u("s")} />
      <g className="gb-pose">
        <g className="gb-breathe">
          {old ? (
            <image href={old.body} x="-15" y="-15" width="130" height="130" />
          ) : fur ? (
            <>
              {!body && FUR[furShape].parts.map(([d]) => <path key={d} d={d} fill={u("b")} />)}
              {body && <image href={body} x="-10" y="-10" width="120" height="120" />}
            </>
          ) : gloss ? (
            <image href={gloss} {...GLOSS_BOX} />
          ) : (
            [...glass.back, glass.d].map((d) => <path key={d} d={d} fill={u("b")} />) // the flat shape until the glossy one is drawn
          )}
          <g className="gb-look">{eye("gb-l", 40)}{eye("gb-r", 60)}</g>
        </g>
      </g>
      {paw && (
        <>
          <g className="gb-hand gb-a"><image href={paw} {...(old ? PAW_OLD : PAW)} /></g>
          <g className="gb-hand gb-b"><g transform="matrix(-1 0 0 1 100 0)"><image href={paw} {...(old ? PAW_OLD : PAW)} /></g></g>
        </>
      )}
      {badge && sign("gb-question", "#2453e6", <><path d="M-5-4.5C-5-8-2.8-9.8 0-9.8S5.2-8 5.2-4.8C5.2-1.2 0-1 0 3" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" /><circle cy="8.6" r="2.3" fill="#fff" /></>)}
      {badge && sign("gb-access", "#ffb21f", <><path d="M-4.5-1V-4.5A4.5 4.5 0 0 1 4.5-4.5V-1" fill="none" stroke="#2b1a00" strokeWidth="3" /><rect x="-8" y="-2" width="16" height="11.5" rx="3" fill="#2b1a00" /></>)}
    </svg>
  );
});
// The drawn paw is 16 wide in the middle of its picture, so it is enlarged; the old one fills its picture.
const PAW = { x: -50, y: 20, width: 150, height: 150 };
const PAW_OLD = { x: 8, y: 80, width: 25, height: 25 };
