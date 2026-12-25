"use client";

import React, { useEffect, useState } from "react";
import type { Bot } from "@/lib/personal";
import type { Task, TaskData } from "@/lib/tasks";
import { locale, mark, tr } from "@/lib/i18n";
import { Dialog, Icon, Switch } from "./ui";

type Data = { items: Task[]; log: TaskData["log"]; paused: boolean };
const DAYS = [mark("Sunday"), mark("Monday"), mark("Tuesday"), mark("Wednesday"), mark("Thursday"), mark("Friday"), mark("Saturday")];
const when = (s: Task["schedule"]) => (!s ? tr("Only by hand") : s.kind === "open" ? tr("When the app opens") : s.kind === "daily" ? tr("Every day at {time}", { time: s.time! }) : tr("{day} at {time}", { day: tr(DAYS[s.day ?? 0]), time: s.time! }));
const stamp = (at: number) => new Date(at).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Tasks({ bots, onChat }: { bots: Bot[]; onChat: (threadId: string) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<{ task?: Task; drop?: boolean } | null>(null);
  const [kind, setKind] = useState("");
  const [adding, setAdding] = useState(false); // a double click must not make two daily briefs

  const call = async (body?: Record<string, unknown>): Promise<string | null> => {
    try {
      const res = await fetch("/api/tasks", body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) return d.error || tr("Saving failed.");
      setData(d);
      return null;
    } catch {
      return tr("Lost the connection to the app.");
    }
  };
  const run = (body?: Record<string, unknown>) => void call(body).then((e) => setError(e ?? ""));
  useEffect(() => run(), []);
  // Only while a task runs, and not for a window nobody sees.
  const busy = !!data?.items.some((t) => t.running);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => !document.hidden && run(), 3000);
    return () => clearInterval(timer);
  }, [busy]);

  const open = (task?: Task) => (setKind(task?.schedule?.kind ?? ""), setForm({ task }));
  return (
    <div className="scroll">
      <div className="page ideas tasks">
        <div className="top head">
          <h1>{tr("Tasks")}</h1>
          <div className="acts">
            {!!data?.items.length && bots.length > 0 && !data.items.some((t) => ["Daily brief", tr("Daily brief")].some((n) => n.toLowerCase() === t.title.toLowerCase())) && (
              <button
                type="button"
                className="btn q"
                disabled={adding}
                onClick={() => {
                  setAdding(true);
                  void call({
                    action: "create",
                    title: tr("Daily brief"),
                    botId: bots[0].id,
                    schedule: { kind: "open" },
                    prompt: "Geef een korte, rustige dagstart voor vandaag: agenda-afspraken van vandaag (als gekoppeld), open taken of herinneringen, en 1 belangrijkste focuspunt. Maximaal 6 korte regels.",
                  }).then((e) => (setError(e ?? ""), setAdding(false)));
                }}
              >
                {tr("Add Daily brief")}
              </button>
            )}
            {!!data?.items.length && (
              <button type="button" className="btn" onClick={() => open()}>
                {tr("New task")}
              </button>
            )}
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        {!data ? (
          !error && (
            <div aria-busy="true" aria-label={tr("Loading tasks")}>
              {[0, 1, 2].map((i) => (
                <div key={i} className="li">
                  <div className="sk" style={{ width: 180 }} />
                  <div className="sk" style={{ width: 260 }} />
                </div>
              ))}
            </div>
          )
        ) : (
          <>
            {data.items.length === 0 ? (
              <div className="empty">
                {tr("No tasks yet")}
                <button type="button" className="btn" onClick={() => open()}>
                  {tr("New task")}
                </button>
              </div>
            ) : (
              <>
                <div className="stop">
                  <span>{tr("Stop all tasks")}</span>
                  <Switch on={data.paused} label={tr("Stop all tasks")} onChange={(paused) => run({ action: "stop", paused })} />
                </div>
                <ul>
                  {data.items.map((t) => (
                    <li key={t.id}>
                      <div className="head">
                        <h2 className="t" title={t.title}>{t.title}</h2>
                        <Switch on={t.enabled} label={tr("{name} on schedule", { name: t.title })} onChange={(enabled) => run({ action: "update", id: t.id, enabled })} />
                      </div>
                      <p>{[bots.find((b) => b.id === t.botId)?.name, when(t.schedule)].filter(Boolean).join(" · ")}</p>
                      <div className="acts">
                        <button type="button" className="btn q" disabled={busy} onClick={() => run({ action: "run", id: t.id })}>
                          {t.running ? tr("Running") : tr("Run now")}
                        </button>
                        <button type="button" className="btn q" onClick={() => open(t)}>
                          {tr("Edit")}
                        </button>
                        <button type="button" className="ic s" aria-label={tr("Delete {name}", { name: t.title })} onClick={() => setForm({ task: t, drop: true })}>
                          <Icon n="trash" size={16} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {data.log.length > 0 && (
              <>
                <h2 className="runs">{tr("Runs")}</h2>
                <ul>
                  {[...data.log]
                    .sort((a, b) => b.at - a.at)
                    .slice(0, 20)
                    .map((r) => (
                      <li key={`${r.taskId}-${r.at}`}>
                        <h2 className="t" title={r.title}>{r.title}</h2>
                        <p>{(r.result === "Needs your OK" ? [stamp(r.at), tr(r.result)] : [stamp(r.at), r.ok ? tr("Done") : tr("Failed"), r.ok ? "" : tr(r.result)]).filter(Boolean).join(" · ")}</p>
                        <div className="acts">
                          {/* a new run that asks again; the old action is never replayed */}
                          {r.result === "Needs your OK" && data.items.some((t) => t.id === r.taskId && t.last?.at === r.at) ? (
                            <button type="button" className="btn q" disabled={busy} onClick={() => run({ action: "run", id: r.taskId })}>
                              {tr("Run again")}
                            </button>
                          ) : (
                            !r.ok &&
                            data.items.some((t) => t.id === r.taskId) && (
                              <button type="button" className="btn q" disabled={busy} onClick={() => run({ action: "run", id: r.taskId })}>
                                {tr("Retry")}
                              </button>
                            )
                          )}
                          {r.threadId && (
                            <button type="button" className="btn q" onClick={() => onChat(r.threadId)}>
                              {tr("Open chat")}
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      {form?.drop && <Dialog title={tr("Delete {name}?", { name: form.task!.title })} ok={tr("Delete")} bad onClose={() => setForm(null)} run={() => call({ action: "delete", id: form.task!.id })} />}
      {form && !form.drop && (
        <Dialog
          title={form.task ? tr("Edit task") : tr("New task")}
          ok={form.task ? tr("Save") : tr("Create")}
          onClose={() => setForm(null)}
          run={(f) =>
            call({
              action: form.task ? "update" : "create",
              id: form.task?.id,
              title: f.get("title"),
              prompt: f.get("prompt"),
              botId: f.get("botId"),
              schedule: kind ? { kind, time: f.get("time"), day: Number(f.get("day")) } : null,
              ...(!kind && { enabled: false }), // a task without a time cannot stay switched on
            })
          }
        >
          <label>
            {tr("Name")}
            <input name="title" defaultValue={form.task?.title} maxLength={60} required autoFocus />
          </label>
          <label>
            {tr("What to do")}
            <textarea name="prompt" rows={4} defaultValue={form.task?.prompt} maxLength={4000} required />
          </label>
          <label>
            {tr("Bot")}
            <select name="botId" defaultValue={form.task?.botId ?? bots[0]?.id}>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr("When")}
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">{tr("Only by hand")}</option>
              <option value="open">{tr("When the app opens")}</option>
              <option value="daily">{tr("Every day")}</option>
              <option value="weekly">{tr("Every week")}</option>
            </select>
          </label>
          {kind === "weekly" && (
            <label>
              {tr("Day")}
              <select name="day" defaultValue={form.task?.schedule?.day ?? 1}>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {tr(d)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(kind === "daily" || kind === "weekly") && (
            <label>
              {tr("Time")}
              <input name="time" type="time" defaultValue={form.task?.schedule?.time ?? "08:00"} required />
            </label>
          )}
        </Dialog>
      )}
    </div>
  );
}
