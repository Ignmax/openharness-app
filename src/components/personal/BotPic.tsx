"use client";

import { Icon } from "./ui";
import React, { useEffect, useMemo, useRef } from "react";
import type { Bot } from "@/lib/personal";
import { BotArt } from "../bots/BotArt";
import { fromNumbers, type BotState } from "../bots/shapes";
import { showPaws } from "./bot-panel";

type Look = Pick<Bot, "shape" | "color" | "look">;
type PicProps = { bot: Look; size: number; live?: boolean; working?: boolean; state?: BotState; onChatBar?: boolean };

// Every bot goes through here: from the bot maker or from before it. The body is a picture; eyes and paws are separate,
// so only transforms move. A bot from before keeps its own fur picture until the owner changes its look.
export function BotPic({ bot, size, live = false, working = false, state, onChatBar = false }: PicProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useLife(ref, live, working);
  const look = bot.look ?? fromNumbers(bot.shape, bot.color);
  const old = useMemo(() => (bot.look ? undefined : { body: `/assets/bots/${bot.shape}${bot.color}.webp`, paw: `/assets/bots/3${bot.color}.webp` }), [bot.look, bot.shape, bot.color]);
  return (
    <span ref={ref} aria-hidden="true" className={live ? "gbw live" : "gbw"} style={{ width: size, height: size }}>
      <BotArt look={look} old={old} size={size} badge={false} paws={showPaws(look, onChatBar)} state={state ?? (working ? "working" : "rest")} />
    </span>
  );
}

// What the bot waits for: an answer or your OK.
export type Waits = "question" | "access";

export function BotFace({ bots, size, working, waits }: { bots: Look[]; size: number; working?: boolean; waits?: Waits }) {
  return (
    <span style={{ position: "relative" }} className={waits ? `mini-${waits}` : working ? "mini-b" : undefined}>
      {bots.length > 1 ? (
        <span className="duo">
          {bots.slice(0, 2).map((b, i) => (
            <BotPic key={i} bot={b} size={Math.round(size * 0.7)} state={waits} />
          ))}
        </span>
      ) : (
        bots[0] && <BotPic bot={bots[0]} size={size} state={waits} working={working} />
      )}
      {waits ? (
        <span className={`wt ${waits}`}>
          <Icon n={waits === "question" ? "ask" : "shield"} size={12} />
        </span>
      ) : (
        working && <span className="dot" />
      )}
    </span>
  );
}

const MOODS = ["wave", "peek", "hop", "happy", "sleep"];
export const still = () => document.documentElement.classList.contains("oh-still") || matchMedia("(prefers-reduced-motion: reduce)").matches;
// Tapped or changed: a small jump. Everything below works on classes and CSS variables, never on React state.
export const cheer = (el: Element | null | undefined) => play(el?.querySelector(".live") ?? null, "hop happy", 900);
function play(el: Element | null, moods: string, ms: number) {
  if (!el || el.classList.contains("work") || still()) return;
  el.classList.remove(...MOODS);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(...moods.split(" "));
  setTimeout(() => el.classList.remove(...moods.split(" ")), ms);
}

function useLife(ref: React.RefObject<HTMLSpanElement | null>, live: boolean, working: boolean) {
  const worked = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!live || !el) return;
    el.classList.remove(...MOODS);
    el.classList.toggle("work", working);
    if (worked.current && !working) play(el, "hop happy", 900); // done: one jump
    worked.current = working;
    let seen = Date.now();
    const wake = () => {
      seen = Date.now();
      el.classList.remove("sleep");
    };
    let frame = 0;
    // Eyes and head turn to a point on the screen. The numbers are units of the 100 x 100 drawing.
    const lookAt = (x: number, y: number) => {
      wake();
      if (working || frame || still()) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const r = el.getBoundingClientRect();
        const dx = x - r.x - r.width / 2;
        const dy = y - r.y - r.height / 2;
        const d = Math.hypot(dx, dy) || 1;
        const m = Math.min(d / 80, 1) * 7;
        el.style.setProperty("--x", `${((dx / d) * m).toFixed(1)}px`);
        el.style.setProperty("--y", `${((dy / d) * m).toFixed(1)}px`);
        el.style.setProperty("--r", `${Math.max(-7, Math.min(7, dx / 60)).toFixed(1)}deg`);
      });
    };
    const move = (e: PointerEvent) => lookAt(e.clientX, e.clientY);
    // While you type it reads along with the chat bar.
    const typed = (e: Event) => {
      const box = (e.target as HTMLElement).closest?.(".box")?.getBoundingClientRect();
      if (box) lookAt(box.x + Math.min(box.width, 60 + ((e.target as HTMLTextAreaElement).value?.length ?? 0) * 7), box.y + box.height / 2);
    };
    let timer = 0;
    const tick = () => {
      if (working || still()) return;
      if (Date.now() - seen > 45_000) return el.classList.add("sleep");
      const r = Math.random();
      if (r < 0.35) play(el, "peek", 2200);
      else if (r < 0.55) play(el, "wave happy", 1500);
    };
    const run = () => {
      clearInterval(timer);
      if (!document.hidden) timer = window.setInterval(tick, 6500);
    };
    run();
    document.addEventListener("visibilitychange", run);
    addEventListener("pointermove", move, { passive: true });
    addEventListener("keydown", wake);
    addEventListener("input", typed);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("keydown", wake);
      removeEventListener("input", typed);
    };
  }, [ref, live, working]);
}
