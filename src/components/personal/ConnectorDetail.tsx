import React, { useEffect, useRef, useState } from "react";
import { BUILTIN, catalogEntry, templateOf, toolLabel } from "@/lib/connector-catalog";
import { trustable, type ConnectorView } from "@/lib/connector-types";
import type { Bot, BuiltinConnector, ConnectorId } from "@/lib/personal";
import { tr } from "@/lib/i18n";
import { Back, BotChecks, Busy, change, ConLogo, Examples, Fact, headerValue, hostOf, statusOf, StatusMark, useEscape, type Change, type Status } from "./ConnectorParts";
import { Dialog, Line, Out, Seg, Switch, named } from "./ui";

const VAULT_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

const Head = ({ logo, name, children }: { logo: React.ReactNode; name: string; children: React.ReactNode }) => (
  <div className="cn-head">
    {logo}
    <div>
      <h3>{name}</h3>
      <span className="cn-step">{children}</span>
    </div>
  </div>
);

export function BuiltinDetail({ c, status, bots, busy, onSwitch, toggleBot, err, onBack }: { c: { id: BuiltinConnector; name: string; why: string }; status: Status; bots: Bot[]; busy: boolean; onSwitch: (on: boolean) => void; toggleBot: (id: ConnectorId, b: Bot) => void; err: string; onBack: () => void }) {
  useEscape(onBack);
  const on = bots.some((b) => b.connectors.includes(c.id));
  return (
    <div className="cn-root cn-page">
      <Back label={tr("All connectors")} onClick={onBack} />
      <Head logo={<ConLogo builtin={c.id} name={c.name} big />} name={c.name}>
        <StatusMark s={status} />
      </Head>
      <p className="cn-line">{tr(c.why)}</p>
      {status.why && (
        <p className="cn-err" role="alert">
          {status.why} <a href={VAULT_SETTINGS}>{tr("Open System Settings")}</a>
        </p>
      )}
      <Examples list={BUILTIN[c.id].examples} />
      <section className="cn-sec">
        <h3>{tr("Which bots may use it?")}</h3>
        <BotChecks id={c.id} name={c.name} bots={bots} disabled={busy} onToggle={(b) => toggleBot(c.id, b)} />
      </section>
      {err && (
        <p className="cn-err" role="alert">
          {err}
        </p>
      )}
      <div className="cn-card">
        <Line name={tr("On")}>
          <Switch on={on} label={c.name} disabled={busy || !bots.length} onChange={onSwitch} />
        </Line>
        {c.id !== "obsidian" && (
          <Line name={tr("Sign-in")}>
            <Out href="https://claude.ai/settings/connectors">{tr("Manage on claude.ai")}</Out>
          </Line>
        )}
      </div>
    </div>
  );
}

export function OwnDetail({ s, bots, botsBusy, botErr, online, toggleBot, checkNow, onBack, onRemoved }: { s: ConnectorView; bots: Bot[]; botsBusy: boolean; botErr: string; online: boolean; toggleBot: (id: ConnectorId, b: Bot) => void; checkNow?: boolean; onBack: () => void; onRemoved: () => Promise<void> }) {
  const [busy, setBusy] = useState<Change["action"] | null>(null);
  const [err, setErr] = useState("");
  const [removing, setRemoving] = useState(false);
  const run = useRef(0);
  const live = useRef(false); // state lags a render; this stops a second click right away
  const go = async (body: Change) => {
    if (live.current) return false;
    live.current = true;
    const mine = ++run.current;
    setBusy(body.action);
    setErr("");
    const { error } = await change(body);
    if (mine !== run.current) return false; // cancelled: the answer still lands in the list, this page moved on
    live.current = false;
    setBusy(null);
    if (error) setErr(error);
    return !error;
  };
  const cancel = () => {
    run.current++;
    live.current = false;
    setBusy(null);
  };
  const set = (p: Omit<Extract<Change, { action: "save" }>, "action" | "id">) => go({ action: "save", id: s.id, ...p });
  const check = () => go({ action: "test", id: s.id });
  useEffect(() => {
    if (checkNow) void check();
    return () => void run.current++;
  }, []);
  useEscape(() => (busy === "test" ? cancel() : onBack()));

  const entry = catalogEntry(s.catalog);
  const status = statusOf(s);
  const test = s.lastTest;
  const off = !!busy;
  const tools = [...new Set([...(test?.tools ?? []), ...s.allowTools])];
  const reads = tools.filter((t) => test?.reads?.includes(t));
  const rest = tools.filter((t) => !reads.includes(t));
  const [also, end] = tr("You can also {link}.").split("{link}");
  const markable = new Set([...trustable(test?.tools ?? []), ...s.allowTools]);
  const headers = s.headerNames.length ? s.headerNames : s.kind === "stdio" || entry?.auth === "none" ? [] : [entry?.header ?? "Authorization"];
  const badKey = status.tone === "warn";

  const list = (title: string, l: string[]) => l.length > 0 && <Tools key={title} title={title} tools={l} s={s} off={off} markable={markable} onMark={(allowTools) => void set({ allowTools })} />;
  const keyForm = headers.length > 0 && (
    <section className="cn-sec">
      <h3>{tr("Key")}</h3>
      <form
        className="cn-newkey"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          const values = Object.fromEntries(headers.map((h) => [h, s.kind === "stdio" ? String(f.get(h)).trim() : headerValue(h, entry ? templateOf(entry) : "", String(f.get(h)))]));
          if (Object.values(values).some((v) => !v)) return setErr(tr("Paste your new key first."));
          if (!(await set({ headers: values }))) return;
          form.reset();
          await check();
        }}
      >
        {headers.map((h) => (
          <input key={h} name={h} type="password" autoComplete="off" spellCheck={false} aria-label={headers.length > 1 ? tr("New key for {name}: {field}", { name: s.name, field: h }) : tr("New key for {name}", { name: s.name })} placeholder={headers.length > 1 ? h : s.hasSecret ? tr("Saved. Paste a new one") : tr("Paste your key")} />
        ))}
        <button className={badKey ? "btn" : "btn q"} disabled={off || !online}>
          {s.hasSecret ? tr("Replace") : tr("Save")}
        </button>
      </form>
      {entry?.getKey && <Out href={entry.getKey}>{tr("Get a key")}</Out>}
    </section>
  );

  return (
    <div className="cn-root cn-page">
      <Back label={tr("All connectors")} onClick={onBack} />
      <Head logo={<ConLogo entry={entry} name={s.name} big />} name={named(s.name)}>
        <span role="status">{busy === "test" ? <Busy text={tr("Checking")} /> : <StatusMark s={status} />}</span>
        {busy === "test" ? (
          <button type="button" className="cn-link" onClick={cancel}>
            {tr("Cancel")}
          </button>
        ) : (
          <button type="button" className="cn-link" disabled={off || !online} onClick={() => void check()}>
            {tr("Check again")}
          </button>
        )}
      </Head>
      <p className="cn-line">{entry ? tr(entry.line) : (s.kind === "stdio" ? tr("Runs on this Mac") : hostOf(s.url))}</p>
      {!online && <p className="cn-err warn">{tr("You are offline. {name} works again when you are back.", { name: s.name })}</p>}
      {(err || (busy !== "test" && s.enabled && status.why)) && (
        <p className={`cn-err${!err && badKey ? " warn" : ""}`} role="alert">
          {err || status.why}
          {!err && status.text === "Needs a sign-in" && (
            <>
              {" "}
              {also}
              <a href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer">
                {tr("connect it on claude.ai")}
              </a>
              {end}
            </>
          )}
        </p>
      )}
      {badKey && keyForm}
      {entry && <Examples list={entry.examples} />}
      <section className="cn-sec">
        <h3>{tr("Which bots may use it?")}</h3>
        <BotChecks id={s.id} name={s.name} bots={bots} disabled={botsBusy} onToggle={(b) => toggleBot(s.id, b)} />
        {botErr && (
          <p className="cn-err" role="alert">
            {botErr}
          </p>
        )}
      </section>
      <section className="cn-sec">
        <h3>{tr("What it may do")}</h3>
        <div className="cn-card">
          <Line name={tr("Actions you tick")}>
            <Seg label={tr("Actions you tick")} disabled={off} options={[["ask", tr("Ask first")], ["allow", tr("Go ahead")]]} value={s.reads} onChange={(v) => void set({ reads: v })} />
          </Line>
          <Line name={tr("All other actions")}>
            <Seg label={tr("All other actions")} disabled={off} options={[["ask", tr("Ask first")], ["never", tr("Never")]]} value={s.writes} onChange={(v) => void set({ writes: v })} />
          </Line>
        </div>
        {tools.length > 0 ? (
          reads.length ? [list(tr("Reads"), reads), list(tr("Changes"), rest)] : list(tr("Actions"), rest)
        ) : entry ? (
          <dl className="cn-facts">
            <Fact name={tr("Reads")}>{tr(entry.reads)}</Fact>
            <Fact name={tr("Changes")}>{entry.changes ? tr(entry.changes) : tr("Nothing")}</Fact>
          </dl>
        ) : null}
      </section>
      {!badKey && keyForm}
      {entry?.via && <p className="cn-via">{tr(entry.via)}</p>}
      <div className="cn-card">
        <Line name={tr("On")}>
          <Switch on={s.enabled} label={s.name} disabled={off} onChange={(enabled) => void set({ enabled })} />
        </Line>
      </div>
      <button type="button" className="btn q red cn-remove" disabled={off} onClick={() => setRemoving(true)}>
        {tr("Remove {name}", { name: s.name })}
      </button>
      {removing && (
        <Dialog
          title={tr("Remove {name}?", { name: s.name })}
          ok={tr("Remove")}
          bad
          onClose={() => setRemoving(false)}
          run={async () => {
            const { error } = await change({ action: "delete", id: s.id });
            if (!error) await onRemoved();
            return error;
          }}
        >
          <p>{s.hasSecret ? tr("The key is deleted from this Mac, and your bots can no longer use it.") : tr("Your bots can no longer use it.")}</p>
        </Dialog>
      )}
    </div>
  );
}

const FEW = 8;
function Tools({ title, tools, s, off, markable, onMark }: { title: string; tools: string[]; s: ConnectorView; off: boolean; markable: Set<string>; onMark: (l: string[]) => void }) {
  const [all, setAll] = useState(false);
  const few = !all && tools.length > FEW + 2;
  return (
    <div className="cn-tools" role="group" aria-label={title}>
      <h4>
        {title} <span className="num">{tools.length}</span>
      </h4>
      <ul>
        {(few ? tools.slice(0, FEW) : tools).map((t) => (
          <li key={t} title={t}>
            {markable.has(t) ? (
              <label>
                <input type="checkbox" disabled={off} checked={s.allowTools.includes(t)} onChange={(e) => onMark(e.target.checked ? [...s.allowTools, t] : s.allowTools.filter((x) => x !== t))} />
                <span>{toolLabel(t)}</span>
              </label>
            ) : (
              <span>{toolLabel(t)}</span>
            )}
          </li>
        ))}
      </ul>
      {tools.length > FEW + 2 && (
        <button type="button" className="cn-link" onClick={() => setAll(!all)}>
          {all ? tr("Show less") : tr("Show all {n}", { n: tools.length })}
        </button>
      )}
    </div>
  );
}
