"use client";

import { useEffect, useState } from "react";
import { withoutTitle } from "@/lib/ui-u2";
import { Markdown } from "@/components/Markdown";
import { NOTE_LINK } from "@/lib/note-link";
import type { Note, NoteRef, VaultList } from "@/lib/vault-notes";
import { tr } from "@/lib/i18n";
import { Icon } from "./ui";

const get = async <T,>(query: string): Promise<T> => {
  const res = await fetch(`/api/notes${query}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || tr("Could not read your notes."));
  return body as T;
};

const Loading = ({ widths }: { widths: string[] }) => (
  <div aria-busy="true" aria-label={tr("Loading")}>
    {widths.map((width, i) => (
      <div key={i} className="sk" style={{ width, margin: "20px 10px" }} />
    ))}
  </div>
);

export default function Notes() {
  const [list, setList] = useState<VaultList | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [back, setBack] = useState<NoteRef[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    get<VaultList>("").then(setList, (e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    setNote(null);
    setBack(null);
    setError("");
    if (open === null) return;
    let live = true;
    const id = encodeURIComponent(open);
    get<Note>(`?id=${id}`).then((n) => live && setNote(n), (e: Error) => live && setError(e.message));
    get<{ notes: NoteRef[] }>(`?backlinks=${id}`).then((b) => live && setBack(b.notes), () => live && setBack([]));
    return () => void (live = false);
  }, [open]);

  const follow = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href?.startsWith(NOTE_LINK)) return;
    e.preventDefault();
    setOpen(decodeURIComponent(href.slice(NOTE_LINK.length)));
  };

  const match = (list?.notes ?? []).filter((n) => n.title.toLowerCase().includes(q.trim().toLowerCase()));
  const row = (n: NoteRef) => (
    <div key={n.id} className="item">
      <button type="button" onClick={() => setOpen(n.id)}>
        <Icon n="file" />
        <span className="t">{n.title}</span>
      </button>
    </div>
  );

  const [blocked, end] = tr("macOS blocks your vault. Allow OpenHarness in {link}.").split("{link}");
  return (
    <div className="scroll">
      <div className="page notes">
        {open !== null ? (
          <article>
            <button type="button" className="back" onClick={() => setOpen(null)}>
              <Icon n="back" size={15} />
              {tr("Notes")}
            </button>
            {error && <p role="alert">{error}</p>}
            {!note && !error && <Loading widths={["40%", "92%", "85%", "88%", "55%"]} />}
            {note && (
              <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 16 }}>
                  <h1 style={{ flex: 1, minWidth: 0, fontSize: 22, fontWeight: 650, overflowWrap: "anywhere" }}>{note.title}</h1>
                  <a className="btn q" style={{ display: "inline-flex", alignItems: "center" }} href={note.obsidian} target="_blank" rel="noopener noreferrer">
                    {tr("Open in Obsidian")}
                  </a>
                </div>
                {note.away ? (
                  <p className="none">{tr("Not on this Mac yet")}</p>
                ) : (
                  <div onClick={follow}>
                    <Markdown text={withoutTitle(note.markdown, note.title)} />
                  </div>
                )}
                <div className="list">
                  <h2>{tr("Backlinks")}</h2>
                  {!back && <Loading widths={["35%"]} />}
                  {back?.map(row)}
                  {back?.length === 0 && <p className="none">{tr("No backlinks")}</p>}
                </div>
              </>
            )}
          </article>
        ) : (
          <>
            <div className="top">
              <h1>{tr("Notes")}</h1>
            </div>
            <div className="tools">
              <label className="find">
                <Icon n="find" size={15} />
                <input type="search" placeholder={tr("Search notes")} aria-label={tr("Search notes")} value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
            </div>
            {error && <p role="alert">{error}</p>}
            {!list && !error && <Loading widths={["45%", "30%", "60%", "38%", "50%", "42%"]} />}
            {list?.status === "denied" && (
              <p>
                {blocked}<a href="x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders">{tr("System Settings > Privacy & Security > Files and Folders")}</a>{end}
              </p>
            )}
            {/* shortcut: the first 200 matches; search narrows the rest down. */}
            {match.slice(0, 200).map(row)}
            {list && list.status !== "denied" && !match.length && <p className="none">{tr("No notes found")}</p>}
            {match.length > 200 && <p className="none num">{tr("{n} more, search to find them", { n: match.length - 200 })}</p>}
          </>
        )}
      </div>
    </div>
  );
}
