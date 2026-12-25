"use client";

import React, { useState } from "react";
import type { PersonalProject } from "@/lib/personal";
import type { IdeaItem } from "@/lib/types";
import { tr } from "@/lib/i18n";
import { Dialog } from "./ui";

export function Ideas({ ideas, projects, onStart, onChange }: { ideas: IdeaItem[]; projects: Pick<PersonalProject, "id" | "name">[]; onStart?: (idea: IdeaItem) => Promise<string | null | void>; onChange: (a: Record<string, unknown>) => Promise<string | null> }) {
  const [form, setForm] = useState<{ idea?: IdeaItem } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const list = ideas.filter((i) => !i.dismissed);
  const run = async (id: string, f: () => Promise<string | null | void>) => {
    setBusy(id);
    setError((await f()) ?? "");
    setBusy("");
  };
  return (
    <div className="scroll">
      <div className="page ideas">
        <div className="top head">
          <h1>{tr("Ideas")}</h1>
          {list.length > 0 && (
            <button type="button" className="btn" onClick={() => setForm({})}>
              {tr("New idea")}
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {list.length === 0 && (
          <div className="empty">
            {tr("No ideas yet")}
            <button type="button" className="btn" onClick={() => setForm({})}>
              {tr("New idea")}
            </button>
          </div>
        )}
        <ul>
          {list.map((i) => (
            <li key={i.id}>
              <h2 className="t" title={i.title}>{i.title}</h2>
              {projects.some((x) => x.id === i.projectId) && <span className="of t">{projects.find((x) => x.id === i.projectId)?.name}</span>}
              <p>{i.description}</p>
              <div className="acts">
                {onStart && (
                  <button type="button" className="btn q" disabled={!!busy} onClick={() => run(i.id, () => onStart(i))}>
                    {tr("Start in chat")}
                  </button>
                )}
                <button type="button" className="btn q" aria-label={tr("Edit {name}", { name: i.title })} onClick={() => setForm({ idea: i })}>
                  {tr("Edit")}
                </button>
                <button type="button" className="btn q" disabled={!!busy} aria-label={tr("Dismiss {name}", { name: i.title })} onClick={() => run(i.id, () => onChange({ action: "dismiss", ideaId: i.id }))}>
                  {tr("Dismiss")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
      {form && (
        <Dialog
          title={form.idea ? tr("Edit idea") : tr("New idea")}
          ok={form.idea ? tr("Save") : tr("Create")}
          onClose={() => setForm(null)}
          run={(f) => onChange({ action: form.idea ? "update" : "create", id: form.idea?.id, title: f.get("title"), description: f.get("description"), scope: form.idea?.scope === "both" ? "both" : "personal", projectId: f.get("projectId") })}
        >
          <label>
            {tr("Name")}
            <input name="title" defaultValue={form.idea?.title} maxLength={80} required autoFocus />
          </label>
          <label>
            {tr("Description")}
            <textarea name="description" rows={4} defaultValue={form.idea?.description} maxLength={2000} />
          </label>
          <label>
            {tr("Project")}
            <select name="projectId" defaultValue={form.idea?.projectId ?? ""}>
              <option value="">{tr("None")}</option>
              {form.idea?.projectId && !projects.some((x) => x.id === form.idea?.projectId) && <option value={form.idea.projectId}>{tr("Hidden project")}</option>}
              {projects.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        </Dialog>
      )}
    </div>
  );
}
