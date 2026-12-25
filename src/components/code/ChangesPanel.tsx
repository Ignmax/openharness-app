"use client";

import React, { useEffect, useRef, useState } from "react";
import type { FileChange } from "@/lib/projects/changes";
import { Icon } from "../personal/ui";

const BADGE: Record<FileChange["status"], { code: string; label: string; cls: string }> = {
  new: { code: "A", label: "Added", cls: "st-a" },
  changed: { code: "M", label: "Modified", cls: "st-m" },
  deleted: { code: "D", label: "Deleted", cls: "st-d" },
};

const countDiff = (diff: string[]) => {
  let added = 0;
  let removed = 0;
  for (const l of diff) {
    if (l.startsWith("+") && !l.startsWith("+++")) added++;
    else if (l.startsWith("-") && !l.startsWith("---")) removed++;
  }
  return { added, removed };
};

export function ChangesPanel({
  title,
  folder,
  files,
  more,
  loaded,
  loading,
  error,
  onRefresh,
  onClose,
}: {
  title: string;
  folder?: string;
  files: FileChange[];
  more: number;
  loaded: boolean;
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const railRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [selected, setSelected] = useState<string | null>(null);

  const active = files.find((f) => f.path === selected) ?? files[0] ?? null;

  const close = () => {
    const had = railRef.current?.contains(document.activeElement);
    if (had) document.querySelector<HTMLElement>(".oh2 header .pill[aria-label^='Changes']")?.focus({ preventScroll: true });
    onCloseRef.current();
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open],.pop.open")) return;
      e.preventDefault();
      close();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const counts = files.map((f) => ({ f, ...countDiff(f.diff) }));
  const totalAdded = counts.reduce((n, x) => n + x.added, 0);
  const totalRemoved = counts.reduce((n, x) => n + x.removed, 0);

  return (
    <section ref={railRef} className="rail changes-rail" aria-label={`Changes in ${title}`}>
      <div className="rh">
        <h2 className="t">Changes</h2>
        <button type="button" className="ic s" aria-label="Refresh changes" disabled={loading} onClick={onRefresh}>
          <Icon n="refresh" size={16} />
        </button>
        <button type="button" className="ic s" aria-label="Close changes" onClick={close}>
          <Icon n="x" size={16} />
        </button>
      </div>
      <div className="rb">
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        {!folder ? (
          <p className="none">Link a local folder to this project to inspect changes.</p>
        ) : loading && !loaded ? (
          <div className="cd-sk" aria-busy="true" aria-label="Loading changes">
            <div className="sk" style={{ width: "60%", height: 14 }} />
            <div className="sk" style={{ width: "92%", height: 28 }} />
            <div className="sk" style={{ width: "84%", height: 28 }} />
            <div className="sk" style={{ width: "78%", height: 28 }} />
            <div className="sk" style={{ width: "100%", height: 140, marginTop: 8 }} />
          </div>
        ) : files.length === 0 ? (
          <p className="cd-clean" role="status">
            No changes in this session yet
          </p>
        ) : (
          <>
            <div className="cd-sum num" role="status">
              <span>
                {files.length} {files.length === 1 ? "file" : "files"}
                {more > 0 ? ` (+${more} more)` : ""}
              </span>
              <span className="cd-add">+{totalAdded}</span>
              <span className="cd-del">-{totalRemoved}</span>
            </div>
            <div className="cd-files" role="listbox" aria-label="Changed files">
              {counts.map(({ f, added, removed }) => {
                const isOn = active?.path === f.path;
                const b = BADGE[f.status];
                return (
                  <button
                    key={f.path}
                    type="button"
                    role="option"
                    aria-selected={isOn}
                    className={`cd-file${isOn ? " on" : ""}`}
                    onClick={() => setSelected(f.path)}
                  >
                    <span className={`cd-st ${b.cls}`} title={b.label}>
                      {b.code}
                    </span>
                    <span className="t">{f.path}</span>
                    <span className="cd-cnt num">
                      {added > 0 && <span className="cd-add">+{added}</span>}
                      {removed > 0 && <span className="cd-del">-{removed}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
            {active && (
              <div className="cd-view">
                <div className="cd-vh">
                  <span className="t">{active.path}</span>
                  {active.note && <small>{active.note}</small>}
                </div>
                {active.diff.length > 0 ? (
                  <pre className="cd-diff">
                    {active.diff.map((line, i) => {
                      const cls = line.startsWith("+") ? "a" : line.startsWith("-") ? "d" : line.startsWith("@") ? "h" : "";
                      return (
                        <span key={i} className={cls || undefined}>
                          {line}
                          {"\n"}
                        </span>
                      );
                    })}
                  </pre>
                ) : (
                  <p className="none">{active.note || "No text diff available"}</p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
