"use client";

import React, { useEffect, useState } from "react";
import { countOf } from "@/lib/slim";
import type { Bot, DeletedBot } from "@/lib/personal";
import type { ChatThread } from "@/lib/types";
import { lang, tr, trn } from "@/lib/i18n";
import { BotPic } from "./BotPic";
import type { Act } from "./Chat";
import { Dialog, Group, Icon, Line } from "./ui";

const talks = (l: ChatThread[]) => l.filter((t) => countOf(t) > 0).length;

// The one question before a bot goes, from every place that can delete it.
export function DeleteBot({ bot, threads, act, onClose, onDeleted }: { bot: Bot; threads: ChatThread[]; act: Act; onClose: () => void; onDeleted: () => void }) {
  const [tasks, setTasks] = useState(0);
  useEffect(() => {
    fetch("/api/tasks")
      .then((r) => r.json())
      .then((d) => setTasks(d.items.filter((t: { botId: string; enabled: boolean }) => t.botId === bot.id && t.enabled).length))
      .catch(() => {});
  }, [bot.id]);
  const all = threads.filter((t) => t.bots?.includes(bot.id));
  const alone = all.filter((t) => t.bots!.length === 1);
  const n = talks(alone.filter((t) => !t.incognito));
  return (
    <Dialog
      title={tr("Delete {name}?", { name: bot.name })}
      ok={tr("Delete")}
      bad
      onClose={onClose}
      run={async () => {
        const { error } = await act({ action: "bot.delete", id: bot.id });
        if (!error) onDeleted();
        return error ?? null;
      }}
    >
      {n > 0 && <p>{trn(n, "{n} chat goes along.", "{n} chats go along.")}</p>}
      {all.length > alone.length && <p>{tr("Groups go on without this bot.")}</p>}
      {alone.some((t) => t.incognito) && <p>{tr("Its private chat is gone for good.")}</p>}
      {tasks > 0 && <p>{trn(tasks, "{n} task is switched off.", "{n} tasks are switched off.")}</p>}
      <p>{tr("You can put it back under Settings, Bots. What it remembers stays in Memory.")}</p>
    </Dialog>
  );
}

export function DeletedBots({ bin, act }: { bin: DeletedBot[]; act: Act }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [purge, setPurge] = useState<DeletedBot | null>(null);
  if (!bin.length) return null;
  const restore = async (id: string) => {
    setBusy(true);
    setErr((await act({ action: "bot.restore", id })).error ?? "");
    setBusy(false);
  };
  return (
    <>
      <Group title={tr("Deleted bots")}>
        {bin.map((x) => (
          <Line key={x.bot.id} name={x.bot.name} pre={<BotPic bot={x.bot} size={34} state="asleep" />} sub={[new Date(x.at).toLocaleDateString(lang(), { day: "numeric", month: "short" }), talks(x.threads) > 0 && trn(talks(x.threads), "{n} chat", "{n} chats")].filter(Boolean).join(" · ")}>
            <span className="acts">
              <button type="button" className="btn q" disabled={busy} aria-label={tr("Put {name} back", { name: x.bot.name })} onClick={() => void restore(x.bot.id)}>
                {tr("Put back")}
              </button>
              <button type="button" className="ic s" aria-label={tr("Delete {name} for good", { name: x.bot.name })} title={tr("Delete for good")} onClick={() => setPurge(x)}>
                <Icon n="trash" size={16} />
              </button>
            </span>
          </Line>
        ))}
        {err && (
          <p className="err pad" role="alert">
            {err}
          </p>
        )}
      </Group>
      {purge && (
        <Dialog title={tr("Delete {name} for good?", { name: purge.bot.name })} ok={tr("Delete for good")} bad onClose={() => setPurge(null)} run={async () => (await act({ action: "bot.purge", id: purge.bot.id })).error ?? null}>
          <p>{tr("The bot and its chats cannot be put back. What it remembers stays in Memory.")}</p>
        </Dialog>
      )}
    </>
  );
}

// Every bot is deleted: the ways on.
export function NoBots({ bin, act, children }: { bin: DeletedBot[]; act: Act; children: React.ReactNode }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const make = async (a: Record<string, unknown>) => {
    setBusy(true);
    setErr((await act(a)).error ?? "");
    setBusy(false);
  };
  return (
    <main className="no-bots">
      <h1>{tr("There are no bots")}</h1>
      <div className="acts">
        <button type="button" className="btn p" disabled={busy} onClick={() => void make({ action: "bot.create" })}>
          {tr("New bot")}
        </button>
        <button type="button" className="btn q" disabled={busy} onClick={() => void make({ action: "bot.setup" })}>
          {tr("Help with setup")}
        </button>
      </div>
      {err && (
        <p className="err" role="alert">
          {err}
        </p>
      )}
      <DeletedBots bin={bin} act={act} />
      <div className="acts">{children}</div>
    </main>
  );
}
