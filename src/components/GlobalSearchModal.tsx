"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ChatThread } from "@/lib/types";
import { previewOf } from "@/lib/slim";
import { tr } from "@/lib/i18n";
import { named } from "@/components/personal/ui";
import { useChatSearch } from "./useChatSearch";

interface GlobalSearchModalProps {
  threads: ChatThread[];
  onClose: () => void;
  onSelectThread: (threadId: string) => void;
}

/** Search across chats (⌘K). Self-contained in .oh2-vars with focus trap and Escape. */
export function GlobalSearchModal({ threads, onClose, onSelectThread }: GlobalSearchModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(-1); // -1: nothing typed or picked, so Enter does nothing

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const input = panel?.querySelector<HTMLElement>("input");
    (input ?? panel)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === "Tab" && panel) {
        const items = [...panel.querySelectorAll<HTMLElement>("button, input")].filter((el) => !el.hasAttribute("disabled"));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      before?.focus?.();
    };
  }, []);

  const rows = useMemo(
    () =>
      threads.map((t) => ({ thread: t, preview: previewOf(t) })),
    [threads]
  );
  const q = query.trim().toLowerCase();
  const inChats = useChatSearch(query);
  const ordered = q
    ? rows.filter(({ thread, preview }) => inChats.ids.has(thread.id) || named(thread.title).toLowerCase().includes(q) || preview.toLowerCase().includes(q))
    : rows;
  const sel = Math.min(selectedIdx < 0 && q ? 0 : selectedIdx, ordered.length - 1);

  const choose = (id: string) => {
    onSelectThread(id);
    onClose();
  };

  return (
    <div
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-[640px] rounded-[20px] border border-[var(--line)] bg-[var(--pop)] pb-3 text-[var(--ink)] shadow-[0_24px_60px_var(--shadow-color)] outline-none"
      >
        <h2 id={titleId} className="sr-only">
          {tr("Search chats")}
        </h2>
        <div className="flex h-[60px] items-center gap-3.5 border-b border-[var(--line)] px-5">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx(Math.min(ordered.length - 1, sel + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx(Math.max(0, sel - 1));
              } else if (e.key === "Enter" && ordered[sel]) {
                e.preventDefault();
                choose(ordered[sel].thread.id);
              }
            }}
            placeholder={tr("Search your chats")}
            aria-label={tr("Search your chats")}
            aria-controls="oh-search-results"
            aria-activedescendant={ordered[sel] ? `oh-search-${ordered[sel].thread.id}` : undefined}
            className="w-full bg-transparent text-[16px] text-[var(--ink)] placeholder-[var(--muted)] outline-none"
          />
          <kbd className="rounded-[6px] border border-[var(--line)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]">{tr("esc")}</kbd>
        </div>

        <div className="flex flex-col gap-0.5 px-3 pt-3">
          <span className="px-3 pb-1.5 text-[12px] font-medium text-[var(--muted)]">
            {q ? tr("Results ({n})", { n: ordered.length }) : tr("Recent")}
          </span>

          {ordered.length === 0 ? (
            <div className="px-3 py-6 text-center text-[13.5px] text-[var(--muted)]">{inChats.busy ? tr("Searching…") : tr("Nothing found.")}</div>
          ) : (
            <div id="oh-search-results" role="listbox" aria-label={tr("Chats")} className="flex max-h-[52vh] flex-col gap-0.5 overflow-y-auto">
              {ordered.map(({ thread: t, preview }, idx) => (
                <button
                  key={t.id}
                  id={`oh-search-${t.id}`}
                  type="button"
                  role="option"
                  aria-selected={idx === sel}
                  tabIndex={-1}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => choose(t.id)}
                  className={`flex h-[56px] w-full shrink-0 items-center gap-3 rounded-[12px] px-3 text-left cursor-pointer ${
                    idx === sel ? "bg-[var(--soft)]" : "bg-transparent"
                  }`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--soft)]">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--ink)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 5h16v11H10l-5 4v-4H4z" />
                    </svg>
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[14.5px] font-medium leading-[19px] text-[var(--ink)]">{named(t.title)}</span>
                    <span className="truncate text-[12.5px] leading-[17px] text-[var(--muted)]">{preview || tr("Empty so far")}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
