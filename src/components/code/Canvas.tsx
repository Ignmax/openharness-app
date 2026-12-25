"use client";

import { useEffect, useRef, useState } from "react";
import { CARD, cleanCanvas, fit, readView, toggleLink, visible, zoomAt, type CanvasData, type View } from "@/lib/canvas";
import { Icon } from "../personal/ui";
import "./canvas.css";

export interface Card { id: string; title: string; kind: "Session" | "Idea" }

// What this window saved last, so that opening the canvas again never shows an older copy.
const latest = new Map<string, CanvasData>();

// keepalive lets a save outlive the page, but the browser caps it at 64 KB: only for leaving.
const post = (id: string, canvas: CanvasData, keepalive: boolean) =>
  fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive, body: JSON.stringify({ action: "canvas", id, canvas }) });

export default function Canvas({ projectId, cards, onOpen, onBack }: { projectId: string; cards: Card[]; onOpen: (id: string) => void; onBack: () => void }) {
  const [data, setData] = useState<CanvasData | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [from, setFrom] = useState<string | null>(null); // the card a new line starts at
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const unsaved = useRef<CanvasData | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef<{ id: string | null; x: number; y: number; moved: boolean } | null>(null);
  const fitted = useRef(false);

  // Cards without a saved place take the next one of a grid, below the cards that have one.
  const taken = cards.flatMap((c) => (data?.pos[c.id] ? [data.pos[c.id][1]] : []));
  const top = taken.length ? Math.max(...taken) + CARD.h + 40 : 0;
  let free = 0;
  const at = new Map(
    cards.map((c): [string, [number, number]] => {
      const saved = data?.pos[c.id];
      if (saved) return [c.id, saved];
      const i = free++;
      return [c.id, [(i % 4) * (CARD.w + 40), top + Math.floor(i / 4) * (CARD.h + 40)]];
    }),
  );
  const fitAll = () => setView(fit([...at.values()], size.w, size.h));

  const flush = (leaving = false) => {
    if (timer.current) clearTimeout(timer.current);
    const todo = unsaved.current;
    unsaved.current = null;
    if (todo) post(projectId, todo, leaving).then((r) => setError(r.ok ? "" : "Could not save the canvas."), () => setError("Could not save the canvas."));
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const change = (next: (d: CanvasData) => CanvasData) =>
    setData((d) => {
      if (!d) return d;
      // Every card gets its place saved, so a new session never shifts the others.
      const to = next({ ...d, pos: { ...Object.fromEntries(at), ...d.pos } });
      latest.set(projectId, to);
      unsaved.current = to;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => flushRef.current(), 500);
      return to;
    });
  const move = (id: string, dx: number, dy: number) =>
    change((d) => {
      const [x, y] = d.pos[id];
      return { ...d, pos: { ...d.pos, [id]: [x + dx, y + dy] } };
    });
  const link = (a: string, b: string) => change((d) => ({ ...d, links: toggleLink(d.links, a, b) }));

  useEffect(() => {
    fitted.current = false;
    const cached = latest.get(projectId);
    if (cached) setData(cached);
    else
      fetch(`/api/projects?canvas=${encodeURIComponent(projectId)}`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((r) => setData(cleanCanvas(r.canvas)))
        .catch(() => setError("Could not load the canvas."));
    const leave = () => flushRef.current(true);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [projectId]);

  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    const point = (e: { clientX: number; clientY: number }) => [e.clientX - el.getBoundingClientRect().left, e.clientY - el.getBoundingClientRect().top] as const;
    // Native listeners: React cannot stop the page from zooming or going back.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? 16 : 1;
      const [px, py] = point(e);
      // A pinch on a trackpad arrives as a wheel with ctrlKey.
      if (e.ctrlKey || e.metaKey) setView((v) => zoomAt(v, Math.exp(-Math.max(-50, Math.min(50, e.deltaY * step)) * 0.01), px, py));
      else setView((v) => ({ ...v, x: v.x - e.deltaX * step, y: v.y - e.deltaY * step }));
    };
    // The desktop app (WebKit) reports a pinch as gesture events instead.
    let scale = 1;
    const gesture = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      const factor = e.type === "gesturestart" ? 1 : g.scale / scale;
      scale = g.scale;
      const [px, py] = point(g);
      setView((v) => zoomAt(v, factor, px, py));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", gesture);
    el.addEventListener("gesturechange", gesture);
    return () => {
      watch.disconnect();
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", gesture);
      el.removeEventListener("gesturechange", gesture);
    };
  }, []);

  const viewKey = `oh.canvas.view.${projectId}`;
  useEffect(() => {
    if (fitted.current) {
      try {
        localStorage.setItem(viewKey, JSON.stringify(view));
      } catch {}
      return;
    }
    if (!data || !size.w) return;
    fitted.current = true;
    let saved: View | null = null;
    try {
      saved = readView(localStorage.getItem(viewKey));
    } catch {}
    if (saved) setView(saved);
    else fitAll();
  });

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-nodrag]")) return;
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-card]")?.dataset.card ?? null;
    drag.current = { id, x: e.clientX, y: e.clientY, moved: false };
  };
  const pointer = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      // Only from here on: an earlier capture would swallow the click and double click of a card.
      d.moved = true;
      box.current!.setPointerCapture(e.pointerId);
    }
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.id) move(d.id, dx / view.z, dy / view.z);
    else setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const up = () => void (drag.current = null);

  const zoom = (factor: number) => setView((v) => zoomAt(v, factor, size.w / 2, size.h / 2));
  const reveal = (id: string) => {
    const [x, y] = at.get(id)!;
    if (!visible([x, y], view, size.w, size.h, -CARD.h * view.z)) setView((v) => ({ ...v, x: size.w / 2 - (x + CARD.w / 2) * v.z, y: size.h / 2 - (y + CARD.h / 2) * v.z }));
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>("[data-card]")?.dataset.card;
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
    if (arrow) {
      const step = e.shiftKey ? 100 : 20;
      if (card) move(card, arrow[0] * step, arrow[1] * step);
      else setView((v) => ({ ...v, x: v.x - arrow[0] * step * 2, y: v.y - arrow[1] * step * 2 }));
    } else if (e.key === "+" || e.key === "=") zoom(1.25);
    else if (e.key === "-") zoom(0.8);
    else if (e.key === "0") fitAll();
    else if (e.key === "c" && card) pick(card);
    else if (e.key === "Escape" && from) setFrom(null);
    else return;
    e.preventDefault();
  };
  const pick = (id: string) => {
    if (from && from !== id) link(from, id);
    setFrom(from ? null : id);
  };
  // Dragging from Connect onto another card links them; a click without a drag still picks.
  const dragLink = (a: string) =>
    addEventListener(
      "pointerup",
      (e) => {
        const b = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-card]")?.dataset.card;
        if (!b || b === a) return;
        link(a, b);
        setFrom(null);
      },
      { once: true },
    );

  const title = (id: string) => cards.find((c) => c.id === id)!.title;
  const links = (data?.links ?? []).filter(([a, b]) => at.has(a) && at.has(b)); // a removed card takes its lines with it
  const shown = cards.length > 100 ? cards.filter((c) => visible(at.get(c.id)!, view, size.w, size.h)) : cards;
  const mid = (id: string) => [at.get(id)![0] + CARD.w / 2, at.get(id)![1] + CARD.h / 2];

  return (
    <div className="cv">
      <div className="cv-bar">
        <button type="button" className="pill tx" onClick={onBack}>
          <Icon n="back" size={15} />
          Project
        </button>
        <span className="sp" />
        {from && (
          <span className="cv-hint" role="status">
            Pick a second card
          </span>
        )}
        {error && (
          <span className="cv-hint" role="alert">
            {error}
          </span>
        )}
        <button type="button" className="ic" aria-label="Zoom out" onClick={() => zoom(0.8)}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        </button>
        <span className="cv-zoom">{Math.round(view.z * 100)}%</span>
        <button type="button" className="ic" aria-label="Zoom in" onClick={() => zoom(1.25)}>
          <Icon n="plus" />
        </button>
        <button type="button" className="ic" aria-label="Fit all" onClick={fitAll}>
          <Icon n="all" />
        </button>
      </div>
      <div ref={box} className="cv-box" role="application" aria-label="Canvas" aria-busy={!data} tabIndex={0} onPointerDown={down} onPointerMove={pointer} onPointerUp={up} onPointerCancel={up} onKeyDown={keys}>
        {!data ? (
          [0, 1, 2].map((i) => <div key={i} className="cv-skel" style={{ transform: `translate(${24 + i * (CARD.w + 40)}px,90px)` }} />)
        ) : (
          <div className="cv-world" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.z})` }}>
            <svg className="cv-lines" width="1" height="1" aria-hidden="true">
              {links.map(([a, b]) => (
                <line key={a + b} x1={mid(a)[0]} y1={mid(a)[1]} x2={mid(b)[0]} y2={mid(b)[1]} />
              ))}
            </svg>
            {links.map(([a, b]) => (
              <button
                key={a + b}
                type="button"
                data-nodrag
                className="cv-cut"
                style={{ transform: `translate(${(mid(a)[0] + mid(b)[0]) / 2}px,${(mid(a)[1] + mid(b)[1]) / 2}px) translate(-50%,-50%)` }}
                aria-label={`Remove link between ${title(a)} and ${title(b)}`}
                onClick={() => link(a, b)}
              >
                <Icon n="x" size={14} />
              </button>
            ))}
            {shown.map((c) => (
              <div key={c.id} data-card={c.id} className={`cv-card${from === c.id ? " on" : ""}`} style={{ transform: `translate(${at.get(c.id)![0]}px,${at.get(c.id)![1]}px)` }}>
                <button
                  type="button"
                  className="cv-open"
                  aria-label={`${c.kind}: ${c.title}. Enter opens, arrows move, C connects.`}
                  onFocus={(e) => e.target.matches(":focus-visible") && reveal(c.id)}
                  onClick={(e) => {
                    if (from) pick(c.id);
                    else if (e.detail === 0) onOpen(c.id); // Enter or Space
                  }}
                  onDoubleClick={() => onOpen(c.id)}
                >
                  <small>{c.kind}</small>
                  <span>{c.title}</span>
                </button>
                <button type="button" data-nodrag className="cv-link" aria-pressed={from === c.id} aria-label={`Connect ${c.title}`} onPointerDown={(e) => e.button === 0 && dragLink(c.id)} onClick={() => pick(c.id)}>
                  <Icon n="route" size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
        {data && !cards.length && <p className="cv-none">No sessions or ideas yet</p>}
      </div>
    </div>
  );
}
