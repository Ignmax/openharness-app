"use client";

import { useRef, useState } from "react";
import { area, commentsText, previewAddress, type Mark } from "@/lib/preview";
import { Icon } from "../personal/ui";
import "./preview.css";

export default function PreviewPanel({ projectId, onBack, onSend }: { projectId: string; onBack: () => void; onSend: (text: string) => void }) {
  const store = `oh-preview-${projectId}`;
  const [input, setInput] = useState(() => localStorage.getItem(store) ?? "");
  const [page, setPage] = useState(() => previewAddress(localStorage.getItem(store) ?? "", window.location));
  const [error, setError] = useState("");
  const [run, setRun] = useState(0); // reload: a new frame
  const [drawing, setDrawing] = useState(false);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [line, setLine] = useState<[number, number][] | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const next = useRef(1); // numbers stay with their comment, also after one is removed

  const show = (e: React.FormEvent) => {
    e.preventDefault();
    const found = previewAddress(input, window.location);
    setError(found ? "" : "Use an http address on localhost or 127.0.0.1, not the app's own port.");
    if (!found) return;
    localStorage.setItem(store, found.url);
    setInput(found.url);
    if (found.src !== page?.src) (setMarks([]), (next.current = 1));
    setPage(found);
    setRun((n) => n + 1);
  };

  const point = (e: React.PointerEvent): [number, number] => {
    const r = stage.current!.getBoundingClientRect();
    const pct = (v: number) => Math.min(100, Math.max(0, v * 100));
    return [pct((e.clientX - r.left) / r.width), pct((e.clientY - r.top) / r.height)];
  };
  const add = (points: [number, number][]) => {
    const n = next.current++;
    setMarks((m) => [...m, { n, points, text: "" }]);
  };
  const end = () => {
    if (line) add(line);
    setLine(null);
  };
  const keys = (e: React.KeyboardEvent) => {
    const arrow = ({ ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] } as Record<string, number[]>)[e.key];
    const last = marks.at(-1);
    if (e.key === "Enter") add([[50, 50]]);
    else if (arrow && last) setMarks((m) => m.map((x) => (x === last ? { ...x, points: x.points.map(([a, b]) => [a + arrow[0], b + arrow[1]]) } : x)));
    else if (e.key === "Escape") setDrawing(false);
    else return;
    e.preventDefault();
  };

  const send = () => {
    const r = stage.current!.getBoundingClientRect();
    onSend(commentsText(page!.url, Math.round(r.width), Math.round(r.height), marks.filter((m) => m.text.trim())));
  };
  const path = (points: [number, number][]) => points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("");

  return (
    <div className="pv">
      <form className="pv-bar" onSubmit={show}>
        <button type="button" className="ic" aria-label="Back to project" onClick={onBack}>
          <Icon n="back" />
        </button>
        <input className="pv-url" value={input} onChange={(e) => setInput(e.target.value)} placeholder="localhost:5173" aria-label="Address of your dev server" spellCheck={false} />
        <button type="submit" className="ic" aria-label="Load page">
          <Icon n="refresh" />
        </button>
        <button type="button" className="ic" aria-label="Circle and comment" aria-pressed={drawing} disabled={!page} onClick={() => setDrawing((d) => !d)}>
          <Icon n="edit" />
        </button>
      </form>
      {error && (
        <p className="pv-error" role="alert">
          {error}
        </p>
      )}
      <div className="pv-body">
        <div ref={stage} className="pv-stage">
          {page ? (
            <iframe key={run} src={page.src} title="Preview of your dev server" sandbox="allow-scripts allow-same-origin allow-forms" referrerPolicy="no-referrer" />
          ) : (
            <p className="pv-none">Enter the address of your dev server</p>
          )}
          {drawing && page && (
            <div
              className="pv-draw"
              role="button"
              tabIndex={0}
              aria-label="Draw a circle. Enter adds a mark in the middle, arrows move it, Escape stops."
              onKeyDown={keys}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setLine([point(e)]);
              }}
              onPointerMove={(e) => {
                const p = point(e);
                setLine((l) => l && [...l, p]);
              }}
              onPointerUp={end}
              onPointerCancel={() => setLine(null)}
            >
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {[...marks.map((m) => m.points), ...(line ? [line] : [])].map((p, i) => (
                  <path key={i} d={path(p)} />
                ))}
              </svg>
              {marks.map((m) => {
                const a = area(m.points);
                return (
                  <span key={m.n} className="pv-n" style={{ left: `min(calc(100% - 22px), ${a.left + a.width}%)`, top: `max(22px, ${a.top}%)` }}>
                    {m.n}
                  </span>
                );
              })}
            </div>
          )}
        </div>
        {/* There before the first circle: appearing later would resize the page and move what was circled. */}
        {(drawing || marks.length > 0) && (
          <section className="pv-list" aria-label="Comments">
            {marks.map((m, i) => (
              <div key={m.n} className="pv-item">
                <span className="pv-n">{m.n}</span>
                <textarea
                  rows={2}
                  value={m.text}
                  autoFocus={i === marks.length - 1}
                  aria-label={`Comment ${m.n}`}
                  placeholder="Comment"
                  onChange={(e) => setMarks((all) => all.map((x) => (x.n === m.n ? { ...x, text: e.target.value } : x)))}
                />
                <button type="button" className="ic s" aria-label={`Remove comment ${m.n}`} onClick={() => setMarks((all) => all.filter((x) => x.n !== m.n))}>
                  <Icon n="x" size={14} />
                </button>
              </div>
            ))}
            <button type="button" className="btn" disabled={!marks.some((m) => m.text.trim())} onClick={send}>
              Send to chat
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
