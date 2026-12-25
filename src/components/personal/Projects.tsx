"use client";

import React, { useEffect, useRef, useState } from "react";
import { MAX_FILE_CHARS, MAX_PROJECT_CHARS, PROJECT_ICONS, allChats, dayGroup, type Bot, type PersonalProject } from "@/lib/personal";
import type { ChatThread, IdeaItem } from "@/lib/types";
import { BotPic } from "./BotPic";
import { ChatFace, ChatMenu, Dots, botsOf, type Act } from "./Chat";
import { COLORS, Dialog, Icon, Item, Menu, ProjectIcon, Seg, Switch, ago, named } from "./ui";
import { useChatSearch } from "../useChatSearch";
import { chatTime } from "@/lib/projects/ideas-time";
import { mark, tr, trn } from "@/lib/i18n";

export function ProjectForm({ project, code, act, onClose, onDone }: { code?: boolean; project?: PersonalProject; act: Act; onClose: () => void; onDone?: (id: string) => void }) {
  return (
    <Dialog
      title={project ? tr("Edit project") : tr("New project")}
      ok={project ? tr("Save") : tr("Create")}
      onClose={onClose}
      run={async (f) => {
        const r = await act({ action: project ? "project.save" : "project.create", id: project?.id, code, name: f.get("name"), desc: f.get("desc") });
        if (r.id) onDone?.(r.id);
        return r.error ?? null;
      }}
    >
      <label>
        {tr("Name")}
        <input name="name" defaultValue={project?.name} maxLength={60} required autoFocus />
      </label>
      <label>
        {tr("Description")}
        <textarea name="desc" rows={3} defaultValue={project?.desc} maxLength={300} />
      </label>
    </Dialog>
  );
}

export function ProjectMenu({ p, act, onGone }: { p: PersonalProject; act: Act; onGone?: () => void }) {
  const [ask, setAsk] = useState<"edit" | "delete" | null>(null);
  const save = (x: Partial<PersonalProject>) => act({ action: "project.save", id: p.id, ...x });
  return (
    <>
      <Menu className="ic" label={tr("Options for {name}", { name: p.name })} face={<Dots />}>
        {(close) => (
          <>
            <Item icon="edit" onClick={() => (setAsk("edit"), close())}>
              {tr("Edit")}
            </Item>
            <Item icon="pin" onClick={() => (save({ pinned: !p.pinned }), close())}>
              {p.pinned ? tr("Remove from sidebar") : tr("Keep in sidebar")}
            </Item>
            <Item icon="all" onClick={() => (save({ archived: !p.archived }), close())}>
              {p.archived ? tr("Bring back") : tr("Archive")}
            </Item>
            <hr />
            <Item icon="trash" bad onClick={() => (setAsk("delete"), close())}>
              {tr("Delete")}
            </Item>
          </>
        )}
      </Menu>
      {ask === "edit" && <ProjectForm project={p} act={act} onClose={() => setAsk(null)} />}
      {ask === "delete" && (
        <Dialog
          title={tr("Delete {name}?", { name: p.name })}
          ok={tr("Delete")}
          bad
          onClose={() => setAsk(null)}
          run={async () => {
            const { error } = await act({ action: "project.delete", id: p.id });
            if (!error) onGone?.();
            return error ?? null;
          }}
        >
          <p>{tr("Its chats and files are deleted too.")}</p>
        </Dialog>
      )}
    </>
  );
}

const SORTS = { updated: mark("Last updated"), name: mark("Name") };
export function ProjectList({ projects, act, onOpen, onNew }: { projects: PersonalProject[]; act: Act; onOpen: (id: string) => void; onNew: () => void }) {
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"act" | "arch">("act");
  const [sort, setSort] = useState<keyof typeof SORTS>("updated");
  const list = projects
    .filter((p) => p.archived === (tab === "arch") && `${p.name} ${p.desc}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt));
  const empty = !list.length && !q && tab === "act"; // then the empty state has the only start button
  return (
    <div className="scroll">
      <div className="page">
        <div className="top">
          <h1>{tr("Projects")}</h1>
          {!empty && (
            <button type="button" className="btn" onClick={onNew}>
              {tr("New project")}
            </button>
          )}
        </div>
        {projects.length > 0 && (
          <div className="tools">
            <label className="find">
              <Icon n="find" size={16} />
              <span className="sr">{tr("Search projects")}</span>
              <input value={q} placeholder={tr("Search projects")} onChange={(e) => setQ(e.target.value)} />
            </label>
            <Seg label={tr("Show")} options={[["act", tr("Active")], ["arch", tr("Archived")]]} value={tab} onChange={setTab} />
            <Menu className="chip" label={tr("Sort: {name}", { name: tr(SORTS[sort]) })} face={<><b>{tr(SORTS[sort])}</b><Icon n="down" size={14} /></>}>
              {(close) => (Object.keys(SORTS) as (keyof typeof SORTS)[]).map((s) => (
                <Item key={s} on={s === sort} onClick={() => (setSort(s), close())}>
                  {tr(SORTS[s])}
                </Item>
              ))}
            </Menu>
          </div>
        )}
        <div className="grid">
          {list.map((p) => (
            <div key={p.id} className="tile">
              <button type="button" onClick={() => onOpen(p.id)}>
                <ProjectIcon p={p} size={34} />
                <b className="t" style={{ maxWidth: "100%" }}>
                  {p.name}
                </b>
                <p>{p.desc}</p>
                <small suppressHydrationWarning>{ago(p.updatedAt)}</small>
              </button>
              <ProjectMenu p={p} act={act} />
            </div>
          ))}
        </div>
        {!list.length &&
          (empty ? (
            <div className="empty">
              {tr("No projects yet")}
              <button type="button" className="btn" onClick={onNew}>
                {tr("New project")}
              </button>
            </div>
          ) : (
            <p className="none">{q ? tr("No projects found") : tr("Nothing archived")}</p>
          ))}
      </div>
    </div>
  );
}

const Side = ({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) => (
  <section>
    <div className="hd">
      <h2>{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

const ICON_NAMES: Record<string, string> = { star: mark("star"), book: mark("book"), sun: mark("sun"), bolt: mark("bolt"), heart: mark("heart"), home: mark("home"), code: mark("code"), globe: mark("globe"), cube: mark("cube"), flask: mark("flask"), music: mark("music"), chat: mark("chat") };
const DOC = /\.(pdf|docx?|rtf|odt)$/i; // read on the server, see lib/extract.ts
const base64 = (f: File) =>
  new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).split(",")[1] ?? "");
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });

const fmtChars = (n: number) => (n < 1000 ? tr("{n} chars", { n }) : tr("{n}K chars", { n: (n / 1000).toFixed(1) }));

// Read-only look at what the bots get from a file.
function FilePreview({ projectId, file, onClose }: { projectId: string; file: { id: string; name: string; size: number }; onClose: () => void }) {
  const [res, setRes] = useState<{ text?: string; error?: string } | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      try {
        const r = await fetch(`/api/personal?project=${encodeURIComponent(projectId)}&file=${encodeURIComponent(file.id)}`, { signal: stop.signal });
        const d = await r.json();
        setRes(r.ok ? { text: d.text } : { error: d.error || tr("Could not open this file.") });
      } catch {
        if (!stop.signal.aborted) setRes({ error: tr("Could not open this file.") });
      }
    })();
    return () => stop.abort();
  }, [projectId, file.id]);
  return (
    <Dialog title={file.name} onClose={onClose}>
      <small className="num">{fmtChars(file.size)}</small>
      <div className="file-view">
        {!res ? (
          <div aria-busy="true" aria-label={tr("Loading file")}>
            {[92, 78, 85, 64, 88, 40].map((w) => (
              <div key={w} className="sk" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : res.error ? (
          <p className="err" role="alert">
            {res.error}
          </p>
        ) : (
          <pre className="file-pre" tabIndex={0} role="region" aria-label={tr("Contents of {name}", { name: file.name })}>
            {res.text}
          </pre>
        )}
      </div>
    </Dialog>
  );
}

export function ProjectPage({ p, bots, threads, projects, runningIds, act, onFolder, onChat, onAll, onUseBot, composer, tools, ideas = [], onStartIdea, onAddIdea }: { ideas?: IdeaItem[]; onStartIdea?: (idea: IdeaItem) => Promise<string | null | void>; onAddIdea?: (a: Record<string, unknown>) => Promise<string | null>; p: PersonalProject; bots: Bot[]; threads: ChatThread[]; projects: PersonalProject[]; runningIds: string[]; act: Act; onFolder?: Act; onChat: (id: string) => void; onAll: () => void; onUseBot: (id: string) => void; composer: React.ReactNode; tools?: React.ReactNode }) {
  const file = useRef<HTMLInputElement>(null);
  const [inst, setInst] = useState(false);
  const [folderDlg, setFolderDlg] = useState<"create" | "link" | null>(null);
  const [err, setErr] = useState("");
  const [memErr, setMemErr] = useState("");
  const [ideaErr, setIdeaErr] = useState("");
  const [removing, setRemoving] = useState("");
  const save = (x: Partial<PersonalProject>) => act({ action: "project.save", id: p.id, ...x });
  const chats = threads.filter((t) => t.projectId === p.id).reverse();
  const used = Math.min(100, Math.ceil((p.files.reduce((n, f) => n + f.size, 0) / MAX_PROJECT_CHARS) * 100));
  const [busy, setBusy] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [paste, setPaste] = useState(false);
  const [preview, setPreview] = useState<PersonalProject["files"][number] | null>(null);
  const [newIdea, setNewIdea] = useState(false);
  const [starting, setStarting] = useState(false);
  const upload = async (l: FileList | null) => {
    const all = [...(l ?? [])];
    if (!all.length || busy.length) return;
    setErr("");
    setBusy(all.map((f) => f.name));
    const bad: string[] = [];
    for (const f of all) {
      const doc = DOC.test(f.name);
      let error: string | undefined;
      if (f.size > (doc ? 7_000_000 : 1_000_000)) error = tr("This file is too big.");
      else {
        const text = doc ? "" : await f.text();
        error = text.length > MAX_FILE_CHARS ? tr("This file is too long (max 60,000 chars).") : (await act({ action: "project.addFile", id: p.id, name: f.name, ...(doc ? { data: await base64(f) } : { text }) })).error;
      }
      if (error) bad.push(`${f.name}: ${error}`);
      setBusy((b) => b.slice(1));
    }
    setErr(bad.join("\n"));
    if (file.current) file.current.value = "";
  };
  const addMenu = (className: string, face: React.ReactNode) => (
    <Menu className={className} label={tr("Add files or text")} face={face}>
      {(close) => (
        <>
          <Item icon="file" onClick={() => (close(), file.current?.click())}>
            {tr("Upload files")}
          </Item>
          <Item icon="edit" onClick={() => (close(), setPaste(true))}>
            {tr("Add text")}
          </Item>
        </>
      )}
    </Menu>
  );
  return (
    <div
      className={`scroll${over ? " over" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setOver(false);
        upload(e.dataTransfer.files);
      }}
    >
      <div className="page">
        <button type="button" className="back" onClick={onAll}>
          <Icon n="back" size={14} />
          {tr("All projects")}
        </button>
        <div className="top">
          <Menu label={tr("Change icon")} face={<ProjectIcon p={p} size={44} />}>
            {() => (
              <>
                <div className="pick" role="group" aria-label={tr("Icon")}>
                  {PROJECT_ICONS.map((i) => (
                    <button key={i} type="button" aria-label={tr(ICON_NAMES[i])} aria-pressed={p.icon === i} onClick={() => save({ icon: i })}>
                      <ProjectIcon p={{ icon: i, color: p.color }} size={24} />
                    </button>
                  ))}
                </div>
                <hr />
                <div className="pick" role="group" aria-label={tr("Color")}>
                  {COLORS.map((c, i) => (
                    <button key={c} type="button" aria-label={tr("Color {n}", { n: i + 1 })} aria-pressed={p.color === i} onClick={() => save({ color: i })}>
                      <i style={{ background: c }} />
                    </button>
                  ))}
                </div>
              </>
            )}
          </Menu>
          <h1 className="t">{p.name}</h1>
          {tools}
          <button type="button" className="ic" aria-label={tr("Keep in sidebar")} aria-pressed={p.pinned} onClick={() => save({ pinned: !p.pinned })}>
            <Icon n="pin" />
          </button>
          <ProjectMenu p={p} act={act} onGone={onAll} />
        </div>
        {p.desc && <p className="desc">{p.desc}</p>}
        <p className="pj-meta num">
          {[trn(chats.length, "{n} chat", "{n} chats"), trn(p.files.length, "{n} file", "{n} files"), trn(ideas.length, "{n} idea", "{n} ideas")].join(" · ")}
        </p>
        <div className="two">
          <div>
            {composer}
            <div className="list">
              <h2>{tr("Chats")}</h2>
              {chats.map((t) => (
                <div key={t.id} className="item">
                  <button type="button" onClick={() => onChat(t.id)}>
                    <ChatFace thread={t} bots={bots} size={30} working={runningIds.includes(t.id)} />
                    <span className="pj-chat">
                      <span className="t">{named(t.title)}</span>
                      {chatTime(t.at) && (
                        <small>
                          <time className="num" dateTime={new Date(t.at!).toISOString()} suppressHydrationWarning>
                            {chatTime(t.at)}
                          </time>
                        </small>
                      )}
                    </span>
                  </button>
                  <ChatMenu thread={t} projects={projects} act={act} running={runningIds.includes(t.id)} onGone={() => {}} label={tr("Options for {name}", { name: named(t.title) })} className="ic" face={<Dots />} />
                </div>
              ))}
              {!chats.length && <p className="none">{tr("No chats yet")}</p>}
            </div>
            <div className="list pj-ideas">
              <div className="pj-head">
                <h2>{tr("Ideas")}</h2>
                {onAddIdea && (
                  <button type="button" className="btn q" onClick={() => setNewIdea(true)}>
                    {tr("+ New idea")}
                  </button>
                )}
              </div>
              {ideas.map((i) => (
                <div key={i.id} className="pj-idea">
                  <span className="pj-chat">
                    <span className="t" title={i.title}>{i.title}</span>
                    {i.description && <small className="t">{i.description}</small>}
                  </span>
                  {onStartIdea && (
                    <button
                      type="button"
                      className="btn q"
                      disabled={starting}
                      aria-label={tr("Start {name} in chat", { name: i.title })}
                      onClick={async () => {
                        setStarting(true);
                        setIdeaErr((await onStartIdea(i)) ?? "");
                        setStarting(false);
                      }}
                    >
                      {tr("Start in chat")}
                    </button>
                  )}
                </div>
              ))}
              {!ideas.length && <p className="none">{tr("No ideas yet")}</p>}
              {ideaErr && (
                <p className="err" role="alert">
                  {ideaErr}
                </p>
              )}
            </div>
          </div>
          <div className="side">
            {p.code && onFolder && (
              <Side
                title={tr("Folder")}
                action={
                  <Menu className="ic s" label={tr("Folder options")} face={<Icon n={p.folder ? "edit" : "plus"} size={16} />}>
                    {(close) => (
                      <>
                        <Item icon="all" onClick={() => (setFolderDlg("link"), close())}>
                          {tr("Link existing folder")}
                        </Item>
                        <Item icon="plus" onClick={() => (setFolderDlg("create"), close())}>
                          {tr("New in ~/projects")}
                        </Item>
                        {p.folder && (
                          <>
                            <hr />
                            <Item icon="x" bad onClick={() => (void onFolder({ action: "unlink", id: p.id }), close())}>
                              {tr("Unlink folder")}
                            </Item>
                          </>
                        )}
                      </>
                    )}
                  </Menu>
                }
              >
                {p.folder ? (
                  <p className="cd-path" style={{ margin: 0 }}>
                    <span className="t">{p.folder.replace(/^\/Users\/[^/]+/, "~")}</span>
                  </p>
                ) : (
                  <small>{tr("No local folder linked yet")}</small>
                )}
              </Side>
            )}
            <Side
              title={tr("Bots")}
              action={
                <Menu className="ic s" label={tr("Choose bots")} face={<Icon n="plus" size={16} />}>
                  {() => bots.map((b) => (
                    <Item key={b.id} pre={<BotPic bot={b} size={26} />} on={p.bots.includes(b.id)} onClick={() => save({ bots: p.bots.includes(b.id) ? p.bots.filter((x) => x !== b.id) : [...p.bots, b.id] })}>
                      {b.name}
                    </Item>
                  ))}
                </Menu>
              }
            >
              {p.bots.length ? (
                <div className="bots">
                  {bots.filter((b) => p.bots.includes(b.id)).map((b) => (
                    <button key={b.id} type="button" aria-label={tr("New chat with {name}", { name: b.name })} onClick={() => onUseBot(b.id)}>
                      <BotPic bot={b} size={40} />
                    </button>
                  ))}
                </div>
              ) : (
                <small>{tr("No bots yet")}</small>
              )}
            </Side>
            <Side
              title={tr("Instructions")}
              action={
                <button type="button" className="ic s" aria-label={tr("Edit instructions")} onClick={() => setInst(true)}>
                  <Icon n={p.instructions ? "edit" : "plus"} size={16} />
                </button>
              }
            >
              {p.instructions ? <p style={{ whiteSpace: "pre-wrap" }}>{p.instructions}</p> : <small>{tr("None yet")}</small>}
            </Side>
            <Side
              title={tr("Files")}
              action={p.files.length || busy.length ? addMenu("ic s", <Icon n="plus" size={16} />) : undefined}
            >
              <input ref={file} type="file" multiple hidden accept=".pdf,.doc,.docx,.rtf,.odt,text/*,.md,.csv,.json,.html,.css,.js,.ts,.tsx,.py,.java,.yml,.yaml,.xml" onChange={(e) => upload(e.target.files)} />
              {p.files.length || busy.length ? (
                <>
                  <div className="l">
                    <small>{tr("{n}% of space used", { n: used })}</small>
                  </div>
                  <div className="bar" style={{ marginBottom: 6 }}>
                    <i style={{ width: `${used}%` }} />
                  </div>
                  {p.files.map((f) => (
                    <div key={f.id} className="file">
                      <button type="button" className="file-open" onClick={() => setPreview(f)}>
                        <Icon n="file" size={16} />
                        <span className="t">{f.name}</span>
                        <small className="num">{fmtChars(f.size)}</small>
                      </button>
                      <button type="button" className="ic s" aria-label={tr("Remove {name}", { name: f.name })} disabled={removing === f.id} onClick={async () => {
                        if (!confirm(`${tr("Remove {name}", { name: f.name })}? ${tr("This cannot be undone.")}`)) return;
                        setRemoving(f.id);
                        setErr((await act({ action: "project.removeFile", id: p.id, fileId: f.id })).error ?? "");
                        setRemoving("");
                      }}>
                        <Icon n="x" size={14} />
                      </button>
                    </div>
                  ))}
                  {busy.map((n, i) => (
                    <div key={i} className="file" role="status" aria-label={tr("Adding {name}", { name: n })}>
                      <Icon n="file" size={16} />
                      <span className="sk t" />
                    </div>
                  ))}
                </>
              ) : (
                addMenu("drop", <><Icon n="file" size={18} />{tr("Add files")}</>)
              )}
              {err && (
                <p className="err" role="alert">
                  {err}
                </p>
              )}
            </Side>
            <Side title={tr("Memory")}>
              <div className="set">
                <span>{tr("Use account memory")}</span>
                <Switch on={p.useAccountMemory !== false} label={tr("Use account memory")} onChange={(useAccountMemory) => void save({ useAccountMemory }).then((r) => setMemErr(r.error ?? ""))} />
              </div>
              {memErr && (
                <p className="err" role="alert">
                  {memErr}
                </p>
              )}
            </Side>
          </div>
        </div>
      </div>
      {paste && (
        <Dialog title={tr("Add text")} ok={tr("Add")} onClose={() => setPaste(false)} run={async (f) => (await act({ action: "project.addFile", id: p.id, name: f.get("n"), text: f.get("t") })).error ?? null}>
          <label>
            {tr("Name")}
            <input name="n" maxLength={80} required autoFocus />
          </label>
          <label>
            {tr("Text")}
            <textarea name="t" rows={9} required />
          </label>
        </Dialog>
      )}
      {preview && <FilePreview key={preview.id} projectId={p.id} file={preview} onClose={() => setPreview(null)} />}
      {newIdea && onAddIdea && (
        <Dialog title={tr("New idea")} ok={tr("Create")} onClose={() => setNewIdea(false)} run={(f) => onAddIdea({ action: "create", title: f.get("title"), description: f.get("description"), scope: "personal", projectId: p.id })}>
          <label>
            {tr("Name")}
            <input name="title" maxLength={80} required autoFocus />
          </label>
          <label>
            {tr("Description")}
            <textarea name="description" rows={4} maxLength={2000} />
          </label>
        </Dialog>
      )}
      {folderDlg && onFolder && (
        <Dialog
          title={folderDlg === "create" ? tr("New folder in ~/projects") : tr("Link existing folder")}
          ok={folderDlg === "create" ? tr("Create") : tr("Link")}
          onClose={() => setFolderDlg(null)}
          run={async (f) =>
            (
              await onFolder(
                folderDlg === "create"
                  ? { action: "create", id: p.id, name: f.get("name") }
                  : { action: "link", id: p.id, dir: f.get("dir") },
              )
            ).error ?? null
          }
        >
          {folderDlg === "create" ? (
            <label>
              {tr("Folder name (inside ~/projects)")}
              <input name="name" defaultValue={p.name} maxLength={60} required autoFocus />
            </label>
          ) : (
            <label>
              {tr("Full folder path (outside Desktop/Documents)")}
              <input name="dir" defaultValue={p.folder ?? ""} placeholder="/Users/you/projects/my-app" maxLength={1000} required autoFocus />
            </label>
          )}
        </Dialog>
      )}
      {inst && (
        <Dialog title={tr("Instructions")} ok={tr("Save")} onClose={() => setInst(false)} run={async (f) => (await act({ action: "project.save", id: p.id, instructions: f.get("i") })).error ?? null}>
          <label>
            <span className="sr">{tr("Instructions")}</span>
            <textarea name="i" rows={9} defaultValue={p.instructions} maxLength={8000} autoFocus />
          </label>
        </Dialog>
      )}
    </div>
  );
}

// Loose chats: start one at the top, find the old ones below.
export function ChatsPage({ bots, threads, projects, runningIds, act, onChat, composer }: { bots: Bot[]; threads: ChatThread[]; projects: PersonalProject[]; runningIds: string[]; act: Act; onChat: (id: string) => void; composer: React.ReactNode }) {
  const [q, setQ] = useState("");
  const all = allChats(threads);
  const who = (t: ChatThread) => botsOf(t, bots).map((b) => b.name).join(", ");
  const word = q.trim().toLowerCase();
  const found = useChatSearch(q);
  const list = all.filter((t) => named(t.title).toLowerCase().includes(word) || found.ids.has(t.id));
  const now = new Date();
  const groups = [...new Set(list.map((t) => dayGroup(t.at, now)))];
  return (
    <div className="scroll">
      <div className="page chats">
        <div className="top">
          <h1>{tr("Chats")}</h1>
        </div>
        {composer}
        {all.length > 0 && (
          <div className="tools">
            <label className="find">
              <Icon n="find" size={16} />
              <span className="sr">{tr("Search chats")}</span>
              <input value={q} placeholder={tr("Search chats")} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
        )}
        {groups.map((g) => (
          <div key={g} className="list">
            <h2 suppressHydrationWarning>{tr(g)}</h2>
            {list.filter((t) => dayGroup(t.at, now) === g).map((t) => (
              <div key={t.id} className="item">
                <button type="button" onClick={() => onChat(t.id)}>
                  <ChatFace thread={t} bots={bots} size={30} working={runningIds.includes(t.id)} />
                  <span className="t">{named(t.title)}</span>
                  {who(t) !== t.title && <span className="st">{who(t)}</span>}
                </button>
                <ChatMenu thread={t} projects={projects} act={act} running={runningIds.includes(t.id)} onGone={() => {}} label={tr("Options for {name}", { name: named(t.title) })} className="ic" face={<Dots />} />
              </div>
            ))}
          </div>
        ))}
        {all.length > 0 && !list.length && <p className="none" role="status">{found.busy ? tr("Searching…") : tr("No chats found")}</p>}
      </div>
    </div>
  );
}
