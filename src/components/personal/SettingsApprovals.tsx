import React, { useEffect, useState } from "react";
import { Group, Icon, Line } from "./ui";
import { mark, tr } from "@/lib/i18n";

// What the code does today: permissions.ts and personalToolRule decide between free and a card, guard.ts blocks the rest.
const RULES: [string, string[]][] = [
  [mark("Runs freely"), [mark("Reading calendar, files and designs in a connected app"), mark("Tools you ticked yourself at a connector you added"), mark("Reading notes in your vault"), mark("Asking you a question"), mark("Full access only: a calendar event without guests")]],
  [mark("Asks you first"), [mark("Changes in a connected app"), mark("A tool of a connector you added, unless you let that tool run freely"), mark("What a scheduled task wants to change, by the same rules as a chat")]],
  [mark("Never, not even with your OK"), [mark(".env files, keys and passwords"), mark("Keychain and .ssh"), mark("Your diary and client list"), "Webmax", mark("Controlling your screen")]],
];

export function Approvals({ onTasks }: { onTasks?: () => void }) {
  const [tasks, setTasks] = useState<{ on: number; all: number } | null>(null);
  useEffect(() => {
    fetch("/api/tasks")
      .then((r) => r.json())
      .then((d) => Array.isArray(d.items) && setTasks({ all: d.items.length, on: d.items.filter((t: { enabled?: boolean }) => t.enabled).length }))
      .catch(() => {});
  }, []);
  return (
    <>
      <Group>
        <Line name={tr("Scheduled tasks")} sub={tasks ? (tasks.all ? tr("{n} of {total} on", { n: tasks.on, total: tasks.all }) : tr("None yet")) : " "}>
          {onTasks && (
            <button type="button" className="btn q" aria-label={tr("Open scheduled tasks")} onClick={onTasks}>
              {tr("Open")}
            </button>
          )}
        </Line>
      </Group>
      <details className="adv">
        <summary>
          <span>{tr("Approvals")}</span>
          <Icon n="right" size={14} />
        </summary>
        <div className="adv-b">
          {RULES.map(([title, items]) => (
            <section key={title} className="adv-item" aria-label={tr(title)}>
              <b className="t">{tr(title)}</b>
              <ul>
                {items.map((i) => (
                  <li key={i}>{tr(i)}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </details>
    </>
  );
}
