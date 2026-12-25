"use client";

import React, { useEffect, useState } from "react";
import { BUILTIN, catalogEntry, RECOMMENDED } from "@/lib/connector-catalog";
import { MAIN_ACCOUNT } from "@/lib/models";
import { CONNECTORS, SETUP_ID, type Bot } from "@/lib/personal";
import { aiChecks } from "@/lib/setup";
import { mark, tr } from "@/lib/i18n";
import { ConLogo, statusOf, StatusMark, type Status } from "./ConnectorParts";
import { ALL, FoundRow, Row, RowSkeleton, State, stateOf, type Opened } from "./SettingsProviders";
import { Group, Icon, Line, Out, ProviderLogo, loadOwnConnectors, named, useOwnConnectors } from "./ui";
import { loadProviders, providerAction, useProviders } from "./useProviders";

const More = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <details className="adv">
    <summary>
      <span>{title}</span>
      <Icon n="right" size={14} />
    </summary>
    {children}
  </details>
);

interface Con {
  key: string;
  name: string;
  logo: React.ReactNode;
  sub?: string;
  status?: Status;
}

// The chat of the setup bot starts with this: what is connected, what is on this Mac and what is missing.
// Plain checks, so it also works without any AI. Keys are only typed in Settings, where every button here leads.
export function Setup({ bots, onProvider, onConnector, onNewBot }: { bots: Bot[]; onProvider: (p: Opened) => void; onConnector: (key: string) => void; onNewBot: () => void }) {
  const providers = useProviders();
  const own = useOwnConnectors();
  const [failed, setFailed] = useState(false); // the list of own connectors
  const [vaultClosed, setVaultClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState(false);
  const look = () =>
    Promise.all([
      loadOwnConnectors().then(() => setFailed(false), () => setFailed(true)),
      fetch("/api/engine").then((r) => r.json()).then((d) => setVaultClosed(d.vault?.state === "denied"), () => {}),
    ]);
  useEffect(() => {
    if (location.hostname.endsWith(".ts.net")) return setPhone(true); // the server refuses both lists there
    void loadProviders();
    void look();
  }, []);
  const again = async () => {
    setBusy(true);
    // A real check of the Claude login: the list itself may answer from memory. It also reads the list again.
    await Promise.all([providerAction({ action: "check-login", id: "claude", account: MAIN_ACCOUNT }), look()]);
    setBusy(false);
  };
  if (phone) return <p className="src setup">{tr("Setting up works on the Mac only.")}</p>;

  const ai = providers.connected && aiChecks(providers);
  const usedBy = (id: string) => bots.filter((b) => (b.connectors as string[]).includes(id)).map((b) => b.name).join(", ");
  const builtin = (c: (typeof CONNECTORS)[number]): Con => ({ key: c.id, name: c.name, logo: <ConLogo builtin={c.id} name={c.name} /> });
  const on: Con[] = [
    ...(own?.connectors ?? []).map((s) => ({ key: s.id, name: named(s.name), logo: <ConLogo entry={catalogEntry(s.catalog)} name={s.name} />, sub: statusOf(s).why ?? usedBy(s.id), status: statusOf(s) })),
    ...CONNECTORS.filter((c) => usedBy(c.id)).map((c) => ({ ...builtin(c), sub: usedBy(c.id), status: c.id === "obsidian" && vaultClosed ? { text: mark("Blocked"), tone: "bad" as const, icon: "warn" as const } : { text: mark("On"), tone: "on" as const, icon: "ok" as const } })),
  ];
  const off: Con[] = [
    ...CONNECTORS.filter((c) => BUILTIN[c.id] && !usedBy(c.id)).map((c) => ({ ...builtin(c), sub: tr(c.why) })),
    ...(own ? RECOMMENDED.filter((id) => !own.connectors.some((s) => s.catalog === id)).map((id) => catalogEntry(id)!).map((e) => ({ key: e.id, name: e.name, logo: <ConLogo entry={e} name={e.name} />, sub: tr(e.line) })) : []),
  ];
  const rows = (l: Con[]) =>
    l.map((c) => (
      <button key={c.key} type="button" className="set-r go" onClick={() => onConnector(c.key)}>
        {c.logo}
        <span className="g">
          <b>{c.name}</b>
          {c.sub && <small>{c.sub}</small>}
        </span>
        {c.status && <StatusMark s={c.status} />}
        <Icon n="right" size={16} />
      </button>
    ));
  const others = bots.filter((b) => b.id !== SETUP_ID).length;
  return (
    <section className="setup" aria-label={tr("Set up")}>
      {ai && !ai.ready && (
        <p className="setup-say" role="status">
          {tr("No AI is connected yet, so bots cannot answer. Connect one here first.")}
        </p>
      )}
      <Group
        title={tr("Providers")}
        extra={
          <button type="button" className="btn q" disabled={busy} onClick={() => void again()}>
            {busy ? tr("Checking") : tr("Check again")}
          </button>
        }
      >
        {providers.error && (
          <p className="err pad" role="alert">
            {providers.error}
          </p>
        )}
        {!ai && !providers.error && <RowSkeleton n={3} />}
        {ai?.linked.map((c) => <Row key={c.id} id={c.id} name={c.name} side={<State ok={c.ok}>{stateOf(c)}</State>} onClick={() => onProvider(c)} />)}
        {ai?.found.map((f) => <FoundRow key={f.id} f={f} onOpen={onProvider} />)}
        <Row id="all" name={tr("Connect with an API key")} onClick={() => onProvider(ALL)} />
      </Group>
      {!!ai?.missing.length && (
        <More title={tr("Not on this Mac: {n}", { n: ai.missing.length })}>
          {ai.missing.map((x) => (
            <Line key={x.id} name={x.name} pre={<ProviderLogo id={x.id} />}>
              {x.get ? (
                <Out href={x.get}>{tr("Install")}</Out>
              ) : (
                <button type="button" className="btn q" aria-label={tr("API key for {name}", { name: x.name })} onClick={() => onProvider({ id: x.conn, name: "Google" })}>
                  {tr("API key")}
                </button>
              )}
            </Line>
          ))}
        </More>
      )}
      <Group title={tr("Connectors")}>
        {failed && (
          <p className="err pad" role="alert">
            {tr("Your own connectors could not be loaded.")}
          </p>
        )}
        {!own && !failed && <RowSkeleton n={2} />}
        {rows(on)}
        {own && !on.length && <p className="none">{tr("Nothing connected yet.")}</p>}
      </Group>
      {off.length > 0 && <More title={tr("Not connected: {n}", { n: off.length })}>{rows(off)}</More>}
      <Group title={tr("Bots")}>
        <Line name={others ? tr("Your own bots: {n}", { n: others }) : tr("You have no bot of your own yet")} pre={<Icon n="bot" size={20} />}>
          <button type="button" className="btn" onClick={onNewBot}>
            {tr("New bot")}
          </button>
        </Line>
      </Group>
    </section>
  );
}
