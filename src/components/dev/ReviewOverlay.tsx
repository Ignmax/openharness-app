"use client";

import React, { useEffect, useRef, useState } from "react";

type ToolMode = "browse" | "pick" | "circle";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ReviewPin {
  id: number;
  kind: "element" | "area";
  box: Box;
  path?: string; // SVG freehand path for circled regions
  target: string;
  snippet: string;
  note: string;
}

const CloseIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 7l10 10M17 7 7 17" />
  </svg>
);

const STYLES = `
.oh-rv{position:fixed;inset:0;pointer-events:none;z-index:2147483000;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;color:var(--ink)}
.oh-rv button,.oh-rv textarea{font:inherit;color:inherit;margin:0}
.oh-rv button{border:0;background:transparent;cursor:pointer;transition:transform .16s ease,opacity .16s ease}
.oh-rv button:active:not(:disabled){transform:scale(.97)}
.oh-rv button:disabled{opacity:.5;cursor:default}
.oh-rv button:focus-visible,.oh-rv textarea:focus-visible{outline:2px solid var(--act);outline-offset:2px}
.oh-rv-bar{position:fixed;left:12px;bottom:64px;width:224px;display:flex;flex-direction:column;gap:4px;padding:5px;border-radius:14px;background:var(--pop);color:var(--ink);border:1px solid var(--line);box-shadow:0 10px 30px rgb(var(--shade)/.18);pointer-events:auto;font-size:12px}
.oh-rv-row{display:flex;align-items:center;gap:2px}
.oh-rv-row.acts{padding-top:4px;border-top:1px solid var(--line);gap:3px}
.oh-rv-btn{display:inline-flex;align-items:center;justify-content:center;min-height:28px;padding:0 8px;border-radius:9px;color:var(--muted);font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums}
.oh-rv-row.modes .oh-rv-btn{flex:1}
.oh-rv-btn[aria-pressed=true]{background:var(--accent);color:var(--on-accent);font-weight:600}
.oh-rv-btn.on{background:var(--soft);color:var(--ink);font-weight:600}
.oh-rv-btn.primary{flex:1;background:var(--ink);color:var(--sheet);font-weight:600}
.oh-rv-btn.primary:disabled{background:var(--soft);color:var(--muted)}
.oh-rv-btn.copied{background:var(--success-lightest);color:var(--success-darker);font-weight:600}
.oh-rv-btn.bad{color:var(--danger)}
.oh-rv-btn.ic{width:28px;padding:0;flex:none}
.oh-rv-list{position:fixed;left:12px;bottom:146px;width:min(360px,calc(100vw - 24px));max-height:260px;overflow:auto;background:var(--pop);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:10px;box-shadow:0 14px 36px rgb(var(--shade)/.22);pointer-events:auto}
.oh-rv-pin{position:fixed;width:24px;height:24px;border-radius:50%;background:var(--accent);color:var(--on-accent);border:2px solid var(--sheet);font-size:12px;font-weight:700;display:grid;place-items:center;box-shadow:0 2px 8px rgb(var(--shade)/.28);pointer-events:auto;font-variant-numeric:tabular-nums}
.oh-rv-pop{position:fixed;width:min(300px,calc(100vw - 24px));background:var(--pop);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:10px;box-shadow:0 14px 34px rgb(var(--shade)/.24);pointer-events:auto}
.oh-rv-ta{width:100%;box-sizing:border-box;background:var(--soft);color:var(--ink);border:1px solid var(--input);border-radius:8px;padding:6px 8px;font-size:13px;resize:none}
.oh-rv-tip{position:absolute;left:0;background:var(--ink);color:var(--sheet);font-size:11px;line-height:18px;padding:1px 7px;border-radius:5px;white-space:nowrap;max-width:280px;overflow:hidden;text-overflow:ellipsis}
@media (max-width:760px){
  .oh-rv-bar{left:12px;top:64px;bottom:auto;width:auto;max-width:calc(100vw - 24px);flex-direction:row;flex-wrap:wrap;align-items:center;gap:3px;padding:4px 5px}
  .oh-rv-row.modes .oh-rv-btn{flex:none}
  .oh-rv-row.acts{padding-top:0;border-top:0;gap:3px}
  .oh-rv-btn.primary{flex:none}
  .oh-rv-list{left:12px;top:112px;bottom:auto;width:min(366px,calc(100vw - 24px));max-height:40vh}
}
@media (prefers-reduced-motion:reduce){.oh-rv button{transition:none}}
`;

function isOverlayNode(el: Element | null): boolean {
  return !!el?.closest("[data-oh-review='1']");
}

function describeElement(el: Element): { target: string; snippet: string } {
  const tag = el.tagName.toLowerCase();
  const aria = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder");
  const id = el.id ? `#${el.id}` : "";
  const classes =
    typeof el.className === "string"
      ? el.className
          .trim()
          .split(/\s+/)
          .filter((c) => c && !c.startsWith("oh-rv"))
          .slice(0, 3)
          .map((c) => `.${c}`)
          .join("")
      : "";
  const text = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const label = aria ? ` (${aria})` : "";
  return {
    target: `${tag}${id}${classes}${label}`,
    snippet: text,
  };
}

function elementsInBox(box: Box): { target: string; snippet: string } {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const candidates = Array.from(
    document.querySelectorAll("button, a, input, textarea, h1, h2, h3, aside, main, header, nav, dialog, .pill, .box, .row, .card, .me, .them")
  );
  const hits: Element[] = [];
  for (const el of candidates) {
    if (isOverlayNode(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const overlaps = r.left < box.x + box.w && r.right > box.x && r.top < box.y + box.h && r.bottom > box.y;
    if (overlaps) hits.push(el);
  }
  const centerEl = document.elementsFromPoint(cx, cy).find((el) => !isOverlayNode(el));
  const picked = hits.slice(0, 3);
  if (!picked.length && centerEl) picked.push(centerEl);
  if (!picked.length) {
    return { target: `area (${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.w)}x${Math.round(box.h)})`, snippet: "" };
  }
  const labels = picked.map((el) => describeElement(el).target);
  const snippet = picked
    .map((el) => (el.textContent || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" | ")
    .slice(0, 90);
  return { target: labels.join(" + "), snippet };
}

function buildFeedbackMarkdown(pins: ReviewPin[]): string {
  const theme = document.documentElement.dataset.ohTheme || "light";
  const url = `${window.location.pathname}${window.location.search}`;
  const header = [
    `## UI Review Feedback (${window.innerWidth}x${window.innerHeight}, theme: ${theme}, url: ${url})`,
    "",
  ];
  const rows = pins.map((p, idx) => {
    const pos = `${Math.round(p.box.x)},${Math.round(p.box.y)} (${Math.round(p.box.w)}x${Math.round(p.box.h)})`;
    const quote = p.snippet ? ` — text: "${p.snippet}"` : "";
    return `${idx + 1}. **[${p.kind === "area" ? "Circled" : "Element"}]** \`${p.target}\` @ ${pos}${quote}\n   - Note: ${p.note || "(no note)"}`;
  });
  return [...header, ...rows].join("\n");
}

export function ReviewOverlay() {
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState<ToolMode>("browse");
  const [pins, setPins] = useState<ReviewPin[]>([]);
  const [hoverBox, setHoverBox] = useState<{ box: Box; label: string } | null>(null);
  const [draft, setDraft] = useState<{
    kind: "element" | "area";
    box: Box;
    path?: string;
    target: string;
    snippet: string;
    note: string;
  } | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const drawPoints = useRef<[number, number][]>([]);
  const [livePath, setLivePath] = useState<string>("");
  const noteInputRef = useRef<HTMLTextAreaElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("review") === "1") setActive(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        setActive((a) => !a);
      } else if (e.key === "Escape") {
        if (draft) {
          setDraft(null);
        } else if (listOpen) {
          setListOpen(false);
        } else if (mode !== "browse") {
          setMode("browse");
          setHoverBox(null);
          setLivePath("");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft, listOpen, mode]);

  useEffect(() => {
    if (draft) noteInputRef.current?.focus();
  }, [draft]);

  // Pick-element hover & click listeners
  useEffect(() => {
    if (!active || mode !== "pick" || draft) {
      setHoverBox(null);
      return;
    }
    const onMove = (e: PointerEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || isOverlayNode(el)) {
        setHoverBox(null);
        return;
      }
      const r = el.getBoundingClientRect();
      const info = describeElement(el);
      setHoverBox({
        box: { x: r.left, y: r.top, w: r.width, h: r.height },
        label: info.target,
      });
    };
    const onClick = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || isOverlayNode(el)) return;
      e.preventDefault();
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      const info = describeElement(el);
      setHoverBox(null);
      setDraft({
        kind: "element",
        box: { x: r.left, y: r.top, w: r.width, h: r.height },
        target: info.target,
        snippet: info.snippet,
        note: "",
      });
    };
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [active, mode, draft]);

  if (!active) return null;

  const saveDraft = () => {
    if (!draft) return;
    const note = draft.note.trim();
    setPins((prev) => [
      ...prev,
      {
        id: nextId.current++,
        kind: draft.kind,
        box: draft.box,
        path: draft.path,
        target: draft.target,
        snippet: draft.snippet,
        note: note || "(marked without note)",
      },
    ]);
    setDraft(null);
  };

  const copyFeedback = async () => {
    if (!pins.length) return;
    const md = buildFeedbackMarkdown(pins);
    try {
      await navigator.clipboard.writeText(md);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = md;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  // Freehand circle handlers on SVG layer
  const onDrawDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draft) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawPoints.current = [[e.clientX, e.clientY]];
    setLivePath(`M ${e.clientX} ${e.clientY}`);
  };
  const onDrawMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawPoints.current.length) return;
    const pts = drawPoints.current;
    const last = pts[pts.length - 1];
    if (Math.hypot(e.clientX - last[0], e.clientY - last[1]) < 3) return;
    pts.push([e.clientX, e.clientY]);
    setLivePath(pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0]} ${p[1]}`).join(" "));
  };
  const onDrawUp = () => {
    const pts = drawPoints.current;
    drawPoints.current = [];
    if (pts.length < 3) {
      setLivePath("");
      return;
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    const box: Box = {
      x: minX,
      y: minY,
      w: Math.max(18, maxX - minX),
      h: Math.max(18, maxY - minY),
    };
    const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0]} ${p[1]}`).join(" ") + " Z";
    const info = elementsInBox(box);
    setLivePath("");
    setDraft({
      kind: "area",
      box,
      path: pathD,
      target: info.target,
      snippet: info.snippet,
      note: "",
    });
  };

  // Keep draft popover inside viewport
  const popLeft = draft ? Math.min(Math.max(12, draft.box.x), Math.max(12, window.innerWidth - 312)) : 12;
  const popTop = draft
    ? draft.box.y + draft.box.h + 150 < window.innerHeight
      ? draft.box.y + draft.box.h + 10
      : Math.max(12, draft.box.y - 146)
    : 12;

  return (
    <div data-oh-review="1" className="oh2-vars oh-rv">
      <style>{STYLES}</style>

      {/* Drawing layer for Circle mode */}
      {mode === "circle" && !draft && (
        <svg
          data-oh-review="1"
          onPointerDown={onDrawDown}
          onPointerMove={onDrawMove}
          onPointerUp={onDrawUp}
          style={{
            position: "fixed",
            inset: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "auto",
            cursor: "crosshair",
            background: "rgb(var(--shade) / 0.04)",
          }}
        >
          {livePath && (
            <path d={livePath} fill="color-mix(in srgb, var(--info) 12%, transparent)" stroke="var(--info)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          )}
        </svg>
      )}

      {/* Existing pins & circled paths */}
      <svg style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", pointerEvents: "none" }}>
        {pins.map((p) =>
          p.path ? (
            <path key={p.id} d={p.path} fill="color-mix(in srgb, var(--info) 10%, transparent)" stroke="var(--info)" strokeWidth={2} strokeDasharray="5 3" />
          ) : (
            <rect key={p.id} x={p.box.x} y={p.box.y} width={p.box.w} height={p.box.h} rx={6} fill="color-mix(in srgb, var(--info) 10%, transparent)" stroke="var(--info)" strokeWidth={2} />
          )
        )}
        {draft &&
          (draft.path ? (
            <path d={draft.path} fill="color-mix(in srgb, var(--info) 16%, transparent)" stroke="var(--info-darker)" strokeWidth={2.5} />
          ) : (
            <rect x={draft.box.x} y={draft.box.y} width={draft.box.w} height={draft.box.h} rx={6} fill="color-mix(in srgb, var(--info) 16%, transparent)" stroke="var(--info-darker)" strokeWidth={2.5} />
          ))}
      </svg>

      {/* Hover highlight in Pick mode */}
      {hoverBox && (
        <div
          style={{
            position: "fixed",
            left: hoverBox.box.x,
            top: hoverBox.box.y,
            width: hoverBox.box.w,
            height: hoverBox.box.h,
            border: "2px solid var(--info)",
            borderRadius: 6,
            background: "color-mix(in srgb, var(--info) 10%, transparent)",
            pointerEvents: "none",
          }}
        >
          <span className="oh-rv-tip" style={{ top: hoverBox.box.y > 26 ? -24 : 4 }}>
            {hoverBox.label}
          </span>
        </div>
      )}

      {/* Numbered badges on pins */}
      {pins.map((p, idx) => (
        <button
          key={p.id}
          type="button"
          data-oh-review="1"
          className="oh-rv-pin"
          title={`#${idx + 1}: ${p.note} (click to open)`}
          aria-label={`Open note ${idx + 1}`}
          onClick={() => setListOpen(true)}
          style={{ left: Math.max(6, p.box.x - 10), top: Math.max(6, p.box.y - 10) }}
        >
          {idx + 1}
        </button>
      ))}

      {/* Note composer popover */}
      {draft && (
        <div
          data-oh-review="1"
          role="dialog"
          aria-label="Feedback note"
          className="oh-rv-pop"
          style={{ left: popLeft, top: popTop }}
        >
          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {draft.kind === "area" ? "Circled: " : "Element: "}
            <strong style={{ color: "var(--ink)" }}>{draft.target}</strong>
          </div>
          <textarea
            ref={noteInputRef}
            rows={2}
            className="oh-rv-ta"
            value={draft.note}
            placeholder="What should change here? (Enter to save)"
            onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                saveDraft();
              } else if (e.key === "Escape") {
                setDraft(null);
              }
            }}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 8 }}>
            <button
              type="button"
              className="oh-rv-btn on"
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="oh-rv-btn"
              style={{ background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600 }}
              onClick={saveDraft}
            >
              Save
            </button>
          </div>
        </div>
      )}

      {/* Notes list drawer */}
      {listOpen && (
        <div data-oh-review="1" className="oh-rv-list" role="region" aria-label="Review notes">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <strong style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>Review notes ({pins.length})</strong>
            <button type="button" className="oh-rv-btn" onClick={() => setListOpen(false)}>
              Close
            </button>
          </div>
          {pins.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>No pins yet. Choose &ldquo;Pick&rdquo; or &ldquo;Circle&rdquo;.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {pins.map((p, idx) => (
                <div
                  key={p.id}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    padding: "6px 8px",
                    borderRadius: 9,
                    background: "var(--soft)",
                    fontSize: 12,
                  }}
                >
                  <span style={{ fontWeight: 700, color: "var(--info)", fontVariantNumeric: "tabular-nums" }}>#{idx + 1}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: "var(--muted)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.target}</div>
                    <div style={{ color: "var(--ink)", marginTop: 2 }}>{p.note}</div>
                  </div>
                  <button
                    type="button"
                    className="oh-rv-btn bad ic"
                    aria-label={`Remove pin ${idx + 1}`}
                    onClick={() => setPins((prev) => prev.filter((x) => x.id !== p.id))}
                  >
                    <CloseIcon size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Floating review toolbar: bottom-left above sidebar footer on desktop, below header pills on mobile */}
      <div data-oh-review="1" role="toolbar" aria-label="Live review bar" className="oh-rv-bar">
        <div className="oh-rv-row modes">
          {(
            [
              ["browse", "Browse", "Browse the app"],
              ["pick", "Pick", "Pick element"],
              ["circle", "Circle", "Circle area"],
            ] as [ToolMode, string, string][]
          ).map(([m, label, tip]) => (
            <button
              key={m}
              type="button"
              className="oh-rv-btn"
              title={tip}
              aria-label={tip}
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setDraft(null);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="oh-rv-row acts">
          <button
            type="button"
            className={`oh-rv-btn${listOpen ? " on" : ""}`}
            aria-expanded={listOpen}
            onClick={() => setListOpen((o) => !o)}
          >
            Notes ({pins.length})
          </button>
          <button
            type="button"
            disabled={pins.length === 0}
            className={`oh-rv-btn ${copied ? "copied" : "primary"}`}
            title="Copy feedback as Markdown"
            aria-label={copied ? "Feedback copied" : "Copy feedback"}
            onClick={copyFeedback}
          >
            {copied ? "Copied" : "Copy"}
          </button>
          {pins.length > 0 && (
            <button
              type="button"
              className="oh-rv-btn bad"
              title="Clear all pins"
              onClick={() => {
                setPins([]);
                setListOpen(false);
              }}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="oh-rv-btn ic"
            aria-label="Hide review bar"
            title="Hide (Alt+Shift+R to reopen)"
            onClick={() => {
              setMode("browse");
              setDraft(null);
              setActive(false);
            }}
          >
            <CloseIcon />
          </button>
        </div>
      </div>
    </div>
  );
}
