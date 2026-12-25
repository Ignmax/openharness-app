"use client";

import React, { useEffect, useRef, useState } from "react";
import { fmtTokens } from "@/lib/hud";
import { MAIN_ACCOUNT, MAX_FAVORITES, MODELS } from "@/lib/models";
import { CLAUDE_USAGE, PROVIDERS, apiModelId, isCliProvider, type Account, type CatalogModel, type Conn, type Found, type ProviderDetail, type ProviderSearchResult } from "@/lib/providers";
import { mark, tr } from "@/lib/i18n";
import { canUse, heirs, popular } from "./picker";
import type { SettingsProps } from "./SettingsLayer";
import { Dialog, Group, Icon, Item, Line, Menu, Out, ProviderLogo, Seg, arrowKeys, named } from "./ui";
import { AccountUsages, PlanUsage, UsageRing, appUsage, planLeft } from "./UsageRing";
import { connOf, providerAction, useProviders } from "./useProviders";

const FOUND: Record<Found["state"], string> = { "signed-in": mark("Signed in"), installed: mark("Installed"), running: mark("Running") };
const keysPage = (d: ProviderDetail) => PROVIDERS.find((p) => p.id === (d.id === "google" ? "gemini" : d.id))?.keys ?? d.doc;

export const RowSkeleton = ({ n, logo = true }: { n: number; logo?: boolean }) => (
  <div role="status" aria-label={tr("Loading")}>
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="set-r">
        {logo && <span className="sk" style={{ width: 26, height: 26, margin: 0 }} />}
        <span className="sk" style={{ width: 90 + ((i * 37) % 70), margin: 0 }} />
      </div>
    ))}
  </div>
);
export const Row = ({ id, name, sub, side, onClick }: { id: string; name: string; sub?: React.ReactNode; side?: React.ReactNode; onClick: () => void }) => (
  <button type="button" className="set-r go" onClick={onClick}>
    {id === ALL.id ? <Icon n="all" size={20} /> : <ProviderLogo id={id} />}
    <span className="g">
      <b>{name}</b>
      {sub && <small className="num">{sub}</small>}
    </span>
    {side}
    <Icon n="right" size={16} />
  </button>
);
const Find = ({ label, value, onChange, onDown }: { label: string; value: string; onChange: (v: string) => void; onDown: (e: React.KeyboardEvent<HTMLElement>) => void }) => (
  <div className="find">
    <Icon n="find" size={16} />
    <input value={value} placeholder={label} aria-label={label} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} onKeyDown={onDown} />
  </div>
);
export const State = ({ ok, children }: { ok: boolean | null; children: React.ReactNode }) => <span className={`stt${ok ? " on" : ok === false ? " bad" : ""}`}>{children}</span>;

export interface Opened {
  id: string;
  name: string;
}
export const ALL: Opened = { id: "all", name: mark("All providers") }; // the full list, a page of its own

export const stateOf = (c: Conn) => (c.ok === false ? (c.kind === "cli" ? tr("Not signed in") : tr("Needs attention")) : c.kind === "key" ? tr("Key ends in {end}", { end: c.hint }) : c.kind === "local" ? tr("On this Mac") : c.ok ? tr("Signed in") : tr("Not checked yet"));
// The account a new chat takes, only when there is a choice.
const activeOf = (c: Conn | null) => (c && c.accounts.length > 1 ? named(c.accounts.find((a) => a.id === c.defaultAccount)?.name ?? "") : undefined);

export function FoundRow({ f, onOpen }: { f: Found; onOpen: (p: Opened) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const use = async (id: string) => {
    setErr("");
    setBusy(true);
    const r = await providerAction({ action: "use", id });
    setBusy(false);
    if (!r.ok) setErr(f.kind === "server" && (!r.error || r.error === tr("{name} did not answer.", { name: f.name })) ? tr("{name} is not running. Open {name} and try again.", { name: f.name }) : r.error!);
  };
  const { cli, api } = f;
  const running = f.state === "running";
  const sub = f.kind === "server" ? (running ? (f.models?.length ? tr("{n} models", { n: f.models.length }) : tr("Running")) : tr("Not running")) : cli?.state === "unsupported" ? cli.reason : cli?.state === "sign-in" ? tr("Not signed in yet") : tr(FOUND[f.state]);
  return (
    <>
      <Line name={f.name} pre={<ProviderLogo id={f.id} />} sub={sub}>
        <span className="acts">
          {f.kind === "server" && (
            <button type="button" className={running ? "btn" : "btn q"} aria-label={tr("Connect {name}", { name: f.name })} disabled={busy} onClick={() => void use(f.id)}>
              {busy ? (running ? tr("Connecting") : tr("Checking")) : tr("Connect")}
            </button>
          )}
          {cli?.state === "on" && (
            <span className="stt on cli-on">
              <Icon n="ok" size={14} />
              {tr("CLI connected")}
            </span>
          )}
          {cli?.state === "sign-in" && (
            <button type="button" className="btn" aria-label={tr("Sign in to {name}", { name: f.name })} onClick={() => onOpen({ id: cli.id, name: f.name })}>
              {tr("Sign in")}
            </button>
          )}
          {cli?.state === "off" && (
            <button type="button" className="btn" aria-label={tr("Use CLI of {name}", { name: f.name })} disabled={busy} onClick={() => void use(cli.id)}>
              {busy ? tr("Connecting") : tr("Use CLI")}
            </button>
          )}
          {api && (
            <button type="button" className="btn q" aria-label={tr("API key for {name}", { name: api.name })} onClick={() => onOpen(api)}>
              {tr("API key")}
            </button>
          )}
        </span>
      </Line>
      {err && (
        <p className="err row-err" role="alert">
          {err}
        </p>
      )}
    </>
  );
}

export function Providers(p: SettingsProps & { open: Opened | null; onOpen: (p: Opened | null) => void }) {
  const { open, onOpen, engineOk } = p;
  const { connected, claude, found, error } = useProviders();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ProviderSearchResult[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let old = false;
    fetch(`/api/providers?q=${encodeURIComponent(q.trim())}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { results: ProviderSearchResult[] }) => {
        if (old) return;
        setResults(d.results);
        setFailed(false);
        if (!q.trim()) setTotal(d.results.length);
      })
      .catch(() => !old && setFailed(true));
    return () => {
      old = true;
    };
  }, [q]);

  if (open && open.id !== ALL.id) return <Detail key={open.id} {...p} id={open.id} conn={connOf({ connected, claude }, open.id)} />;

  const word = q.trim().toLowerCase();
  const hit = (name: string) => name.toLowerCase().includes(word);
  const isMine = (id: string) => !!connected?.some((c) => c.id === id);
  const full = !!open; // the page with every provider
  const mine = full ? [] : (connected?.filter((c) => hit(c.name)) ?? []);
  const withClaude = !full && hit("Claude");
  const here = full ? [] : found.filter((f) => hit(f.name) && !(f.kind === "server" && isMine(f.id)));
  const rest = full ? results : word ? results?.filter((x) => !isMine(x.id)) : results && connected && popular(results, connected);
  const problem = error || (failed ? tr("The list could not be loaded.") : "");
  const claudeOk = claude?.ok ?? engineOk;
  return (
    <div ref={list} onKeyDown={arrowKeys}>
      <Find label={total ? tr("Search {n} providers", { n: total }) : tr("Search providers")} value={q} onChange={setQ} onDown={(e) => arrowKeys(e, list.current)} />
      {problem && (
        <p className="err" role="alert">
          {problem}
        </p>
      )}
      {(mine.length > 0 || withClaude || (!full && !connected && !error)) && (
        <Group title={tr("Connected")}>
          {withClaude && <Row id="claude" name="Claude" sub={activeOf(claude)} side={claudeOk === null ? !error && <span className="sk" style={{ width: 68, margin: 0 }} role="status" aria-label={tr("Checking Claude login")} /> : <State ok={claudeOk}>{claudeOk ? tr("Signed in") : tr("Not signed in")}</State>} onClick={() => onOpen({ id: "claude", name: "Claude" })} />}
          {mine.map((c) => (
            <Row key={c.id} id={c.id} name={c.name} sub={activeOf(c)} side={<State ok={c.ok}>{stateOf(c)}</State>} onClick={() => onOpen(c)} />
          ))}
          {!connected && !error && <RowSkeleton n={1} />}
        </Group>
      )}
      {here.length > 0 && (
        <Group title={tr("Found on this Mac")}>
          {here.map((f) => (
            <FoundRow key={f.id} f={f} onOpen={onOpen} />
          ))}
        </Group>
      )}
      {!rest && !problem && (
        <Group title={full ? undefined : word ? tr("Providers") : tr("Popular")}>
          <RowSkeleton n={full ? 12 : 6} />
        </Group>
      )}
      {!!rest?.length && (
        <Group title={full ? undefined : word ? tr("Providers") : tr("Popular")}>
          <div className="long">
            {rest.map((x) => (
              <Row key={x.id} id={x.id} name={x.name} side={isMine(x.id) ? <State ok>{tr("Connected")}</State> : !x.usable && <span className="stt">{tr("Not supported yet")}</span>} onClick={() => onOpen(x)} />
            ))}
          </div>
        </Group>
      )}
      {!full && !word && total > 0 && (
        <Group>
          <button type="button" className="set-r go" onClick={() => onOpen(ALL)}>
            <Icon n="all" size={20} />
            <span className="g">
              <b className="t">{tr("All {n}", { n: total })}</b>
            </span>
            <Icon n="right" size={16} />
          </button>
        </Group>
      )}
      {rest?.length === 0 && !!word && !mine.length && !here.length && !withClaude && <p className="none">{tr("No providers found")}</p>}
    </div>
  );
}

const price = (n: number) => `$${n >= 1 ? +n.toFixed(2) : +n.toPrecision(2)}`;
const isFree = (m: CatalogModel) => m.in === 0 && m.out === 0;
const facts = (m: CatalogModel) => [m.ctx && tr("{n} context", { n: fmtTokens(m.ctx) }), isFree(m) ? tr("Free") : m.in !== undefined && m.out !== undefined && tr("{in} in, {out} out per 1M", { in: price(m.in), out: price(m.out) })].filter(Boolean).join(" · ");

function Models({ models, favorites, onFavorites }: { models: (CatalogModel & { pick: string })[]; favorites?: string[]; onFavorites?: (l: string[]) => void }) {
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<"all" | "free">("all");
  const list = useRef<HTMLDivElement>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = models.filter((m) => (only === "all" || isFree(m)) && words.every((w) => `${m.name} ${m.id}`.toLowerCase().includes(w)));
  return (
    <Group title={tr("Models")} extra={models.some(isFree) && !models.every(isFree) ? <Seg label={tr("Show")} options={[["all", tr("All")], ["free", tr("Free")]]} value={only} onChange={setOnly} /> : undefined}>
      <div ref={list} onKeyDown={arrowKeys}>
        {models.length > 8 && <Find label={tr("Search {n} models", { n: models.length })} value={q} onChange={setQ} onDown={(e) => arrowKeys(e, list.current)} />}
        <div className="long">
          {shown.map((m) => {
            const on = !!favorites?.includes(m.pick);
            const full = !on && (favorites?.length ?? 0) >= MAX_FAVORITES;
            return (
              <Line key={m.id} name={m.name} sub={facts(m)}>
                {favorites && onFavorites && (
                  <button type="button" className="ic s star" aria-pressed={on} aria-label={tr("{name} as favourite", { name: m.name })} title={full ? tr("At most {n} favourites", { n: MAX_FAVORITES }) : undefined} disabled={full} onClick={() => onFavorites(on ? favorites.filter((f) => f !== m.pick) : [...favorites, m.pick])}>
                    <Icon n="star" size={17} />
                  </button>
                )}
              </Line>
            );
          })}
        </div>
        {!shown.length && <p className="none">{tr("No models found")}</p>}
      </div>
    </Group>
  );
}

// `add`: a key next to these, so it needs a name of its own. `account`: a new key in the place of that one.
function KeyForm({ detail, add, account, onSaved, onCancel }: { detail: ProviderDetail; add?: Account[]; account?: Account; onSaved: () => void; onCancel?: () => void }) {
  const field = useRef<HTMLInputElement>(null); // the key lives only in the field, never in React state
  const name = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  const [named, setNamed] = useState(!add);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string; name?: boolean } | null>(null);
  useEffect(() => {
    if (onCancel) (name.current ?? field.current)?.focus(); // the owner opened it himself
  }, []);
  const run = async (action: "test" | "save") => {
    const key = field.current?.value.trim();
    if (!key || busy) return;
    const label = name.current?.value.trim().toLowerCase();
    if (action === "save" && add?.some((a) => a.name.toLowerCase() === label)) return (name.current!.focus(), setResult({ ok: false, text: tr("There is already a key with this name."), name: true }));
    setBusy(action);
    setResult(null);
    const r = await providerAction(action === "test" ? { action, id: detail.id, key } : { action, id: detail.id, key, name: name.current?.value.trim() || undefined, account: account?.id });
    setBusy(null);
    if (!r.ok) return setResult({ ok: false, text: r.error! });
    if (action === "test") return setResult({ ok: true, text: tr("This key works.") });
    if (field.current) field.current.value = "";
    setFilled(false);
    onSaved();
  };
  return (
    <form
      className="key"
      onSubmit={(e) => {
        e.preventDefault();
        if (filled && named) void run("save");
      }}
    >
      {add && (
        <>
          <label htmlFor="provider-key-name">{tr("Name")}</label>
          <input id="provider-key-name" ref={name} className="in" placeholder={tr("Work")} maxLength={40} autoComplete="off" aria-invalid={result?.name} aria-describedby="provider-key-result" onChange={(e) => (setNamed(!!e.target.value.trim()), setResult(null))} />
        </>
      )}
      <label htmlFor="provider-key">{tr("API key")}</label>
      <input
        id="provider-key"
        ref={field}
        className="in"
        type="password"
        placeholder={tr("Paste your key")}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={result?.ok === false && !result.name}
        aria-describedby="provider-key-result"
        onChange={(e) => {
          setFilled(!!e.target.value.trim());
          setResult(null);
        }}
      />
      <p id="provider-key-result" role="status" className={result ? (result.ok ? "good" : "err") : "stt"}>
        {busy === "test" ? tr("Testing") : busy === "save" ? tr("Testing and saving") : result?.text}
      </p>
      <div className="acts">
        <button className="btn" disabled={!filled || !named || !!busy}>
          {tr("Save")}
        </button>
        <button type="button" className="btn q" disabled={!filled || !!busy} onClick={() => run("test")}>
          {tr("Test key")}
        </button>
        {onCancel && (
          <button type="button" className="btn q" onClick={onCancel}>
            {tr("Cancel")}
          </button>
        )}
        {keysPage(detail) && <Out href={keysPage(detail)}>{tr("Get a key")}</Out>}
      </div>
    </form>
  );
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState<boolean | null>(null);
  useEffect(() => {
    if (done === null) return;
    const t = setTimeout(() => setDone(null), 2000);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button type="button" className="btn q" onClick={() => navigator.clipboard.writeText(text).then(() => setDone(true), () => setDone(false))}>
      <span role="status">{done ? tr("Copied") : done === false ? tr("Copying failed") : tr("Copy")}</span>
    </button>
  );
}

function AccountRow({ conn, a, onReplace, onRemove }: { conn: Conn; a: Account; onReplace: () => void; onRemove: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [rename, setRename] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const cli = conn.kind === "cli";
  const several = conn.accounts.length > 1;
  const isDefault = a.id === conn.defaultAccount;
  const run = async (body: Parameters<typeof providerAction>[0]) => {
    setErr("");
    setBusy(true);
    const r = await providerAction(body);
    setBusy(false);
    if (!r.ok) setErr(r.error!);
    else if (a.signIn) row.current?.querySelector("button")?.focus(); // the command and its button are gone
  };
  const check = () => run({ action: cli ? "check-login" : "refresh", id: conn.id, account: a.id });
  const state = busy ? tr("Checking") : a.signIn ? tr("Not signed in yet") : a.ok === false ? tr("Needs attention") : a.ok === null ? tr("Not checked yet") : cli ? (a.who ?? tr("Signed in")) : tr("Connected");
  const problem = busy ? "" : err || (a.ok === false && !a.signIn ? (a.error ?? (cli ? tr("This login does not work any more.") : tr("This key does not work any more."))) : "");
  return (
    <div className="ac" data-account={a.id} ref={row}>
      <div className="set-r">
        <span className="g">
          <b>
            {named(a.name)}
            {several && isDefault && <span className="cd-tag">{tr("Default")}</span>}
          </b>
          <small className="num" role="status">
            {a.hint && `•••• ${a.hint} · `}
            {state}
          </small>
        </span>
        <Menu className="ic s" label={tr("Options for {name}", { name: named(a.name) })} width={220} face={<Icon n="dots" />}>
          {(close) => (
            <>
              {several && !isDefault && canUse(a) && (
                <Item icon="ok" onClick={() => (close(), void run({ action: "default", id: conn.id, account: a.id }))}>
                  {tr("Make default")}
                </Item>
              )}
              <Item icon="edit" onClick={() => (close(), setRename(true))}>
                {tr("Rename")}
              </Item>
              <Item icon="refresh" disabled={busy} onClick={() => (close(), void check())}>
                {tr("Check")}
              </Item>
              {!cli && (
                <Item icon="swap" onClick={() => (close(), onReplace())}>
                  {tr("Replace key")}
                </Item>
              )}
              {(several || conn.id !== "claude") && ( // the bots cannot work without any Claude login
                <>
                  <hr />
                  <Item icon="trash" bad onClick={() => (close(), onRemove())}>
                    {tr("Remove")}
                  </Item>
                </>
              )}
            </>
          )}
        </Menu>
      </div>
      {a.signIn && (
        <div className="ac-in">
          <small>{tr("Run this in Terminal and sign in there.")}</small>
          <code>{a.signIn}</code>
          <div className="acts">
            <Copy text={a.signIn} />
            <button type="button" className="btn" disabled={busy} onClick={() => void check()}>
              {busy ? tr("Checking") : tr("I signed in, check")}
            </button>
          </div>
        </div>
      )}
      {problem && (
        <p className="err row-err" role="alert">
          {problem}
        </p>
      )}
      {rename && (
        <Dialog
          title={cli ? tr("Rename login") : tr("Rename key")}
          ok={tr("Save")}
          onClose={() => setRename(false)}
          run={async (f) => {
            const r = await providerAction({ action: "rename", id: conn.id, account: a.id, name: String(f.get("name")).trim() });
            return r.ok ? null : r.error!;
          }}
        >
          <label>
            {tr("Name")}
            <input name="name" defaultValue={a.name} maxLength={40} required autoFocus />
          </label>
        </Dialog>
      )}
    </div>
  );
}

function RemoveAccount({ conn, a, onClose, onGone }: { conn: Conn; a: Account; onClose: () => void; onGone: () => Promise<void> }) {
  const next = heirs(conn, a.id);
  const last = conn.accounts.length === 1;
  const main = a.id === MAIN_ACCOUNT;
  if (!last && a.id === conn.defaultAccount && !next.length)
    return (
      <Dialog title={tr("Remove {name}?", { name: named(a.name) })} onClose={onClose}>
        <p>{tr("This is the default, and no other login is signed in yet. Sign in to another one first, or remove the others.")}</p>
      </Dialog>
    );
  return (
    <Dialog
      title={tr("Remove {name}?", { name: last ? conn.name : named(a.name) })}
      ok={tr("Remove")}
      bad
      onClose={onClose}
      run={async (f) => {
        const heir = f.get("heir");
        if (heir) {
          const r = await providerAction({ action: "default", id: conn.id, account: String(heir) });
          if (!r.ok) return r.error!;
        }
        const r = await providerAction({ action: "remove", id: conn.id, account: last ? undefined : a.id });
        if (!r.ok) return r.error!;
        if (last) await onGone();
        return null;
      }}
    >
      <p>{conn.kind === "key" ? tr("The key is deleted from this Mac.") : conn.kind === "local" ? tr("It only leaves OpenHarness and stays on this Mac.") : main ? tr("This login only leaves OpenHarness. You stay signed in to {name} on this Mac.", { name: conn.name }) : tr("This login is removed from OpenHarness.")}</p>
      <p>{tr("Chats that use it do not switch by themselves.")}</p>
      {next.length > 0 && (
        <fieldset className="pl heirs">
          <legend>{tr("Which one becomes the default?")}</legend>
          {next.map((x, i) => (
            <label key={x.id} className="row">
              <input type="radio" name="heir" value={x.id} defaultChecked={i === 0} />
              <span className="t">{x.name}</span>
              {x.hint && <small className="num">{`•••• ${x.hint}`}</small>}
            </label>
          ))}
        </fieldset>
      )}
    </Dialog>
  );
}

// The keys or logins of a connected provider.
function Accounts({ conn, detail, onGone }: { conn: Conn; detail: ProviderDetail | null; onGone: () => Promise<void> }) {
  const [form, setForm] = useState<{ account?: Account } | null>(null);
  const [adding, setAdding] = useState(false);
  const [remove, setRemove] = useState<Account | null>(null);
  const [added, setAdded] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const cli = conn.kind === "cli";
  // What had the focus is gone after a form or a removal.
  const refocus = () => setTimeout(() => document.activeElement === document.body && box.current?.querySelector("button")?.focus());
  const wasForm = useRef(false);
  useEffect(() => {
    if (!form && wasForm.current) refocus();
    wasForm.current = !!form;
  }, [form]);
  // A new login still needs the owner: go to its command.
  const there = conn.accounts.some((a) => a.id === added);
  useEffect(() => {
    if (!there) return;
    const row = box.current?.querySelector<HTMLElement>(`[data-account="${added}"]`);
    row?.scrollIntoView({ block: "nearest" });
    setTimeout(() => row?.querySelector<HTMLElement>(".ac-in button")?.focus({ preventScroll: true }));
    setAdded("");
  }, [added, there]);
  return (
    <div ref={box}>
      <Group
        title={cli ? tr("Logins") : tr("Keys")}
        extra={
          <button type="button" className="btn q" disabled={!!form} onClick={() => (cli ? setAdding(true) : setForm({}))}>
            {cli ? tr("Add login") : tr("Add key")}
          </button>
        }
      >
        {conn.accounts.map((a) => (
          <AccountRow key={a.id} conn={conn} a={a} onReplace={() => setForm({ account: a })} onRemove={() => setRemove(a)} />
        ))}
      </Group>
      {form && detail && (
        <Group title={form.account ? tr("New key for {name}", { name: named(form.account.name) }) : tr("New key")}>
          <KeyForm key={form.account?.id ?? ""} detail={detail} add={form.account ? undefined : conn.accounts} account={form.account} onSaved={() => setForm(null)} onCancel={() => setForm(null)} />
        </Group>
      )}
      {adding && (
        <Dialog
          title={tr("Add login")}
          ok={tr("Add")}
          onClose={() => setAdding(false)}
          run={async (f) => {
            const r = await providerAction({ action: "add-login", id: conn.id, name: String(f.get("name")).trim() });
            if (!r.ok) return r.error!;
            setAdded(r.account ?? "");
            return null;
          }}
        >
          <label>
            {tr("Name")}
            <input name="name" placeholder={tr("Work")} maxLength={40} required autoFocus />
          </label>
        </Dialog>
      )}
      {remove && <RemoveAccount conn={conn} a={remove} onClose={() => (setRemove(null), refocus())} onGone={onGone} />}
    </div>
  );
}

function Local({ conn, onGone }: { conn: Conn; onGone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  return (
    <Group title={tr("On this Mac")}>
      <Line name={conn.name} sub={busy ? tr("Checking") : conn.ok === false ? tr("Needs attention") : conn.ok ? tr("Connected") : tr("Not checked yet")}>
        <span className="acts">
          <button
            type="button"
            className="btn q"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await providerAction({ action: "refresh", id: conn.id });
              setBusy(false);
            }}
          >
            {tr("Check")}
          </button>
          <button type="button" className="btn q red" onClick={() => setRemove(true)}>
            {tr("Remove")}
          </button>
        </span>
      </Line>
      {conn.ok === false && !busy && (
        <p className="err row-err" role="alert">
          {conn.error ?? tr("{name} does not answer.", { name: conn.name })}
        </p>
      )}
      {remove && <RemoveAccount conn={{ ...conn, accounts: conn.accounts.slice(0, 1) }} a={conn.accounts[0] ?? { id: MAIN_ACCOUNT, name: conn.name, hint: "", ok: conn.ok, usage: conn.usage }} onClose={() => setRemove(false)} onGone={onGone} />}
    </Group>
  );
}

const ListSkeleton = ({ title, plan }: { title: string; plan: React.ReactNode }) => (
  <>
    <Group title={title}>
      <RowSkeleton n={1} logo={false} />
    </Group>
    {plan}
    <Group title={tr("Models")}>
      <RowSkeleton n={5} logo={false} />
    </Group>
  </>
);

function Detail({ id, conn, limits, settings, onSettings, onOpen }: SettingsProps & { id: string; conn: Conn | null; onOpen: (p: Opened | null) => void }) {
  const [detail, setDetail] = useState<ProviderDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const { connected, error } = useProviders();
  const cli = isCliProvider(id); // these know their models themselves and are not in the catalogue
  useEffect(() => {
    if (cli) return;
    let gone = false;
    fetch(`/api/providers?id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => !gone && setDetail(d))
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, [id, cli]);
  const stars = { favorites: settings?.favoriteModels, onFavorites: onSettings && ((favoriteModels: string[]) => void onSettings({ favoriteModels })) };
  const onGone = async () => {
    const kept = settings?.favoriteModels.filter((f) => !f.startsWith(`api:${id}/`));
    if (kept && kept.length < settings!.favoriteModels.length) await onSettings?.({ favoriteModels: kept });
    onOpen(null);
  };

  if (failed || (error && !connected))
    return (
      <p className="err" role="alert">
        {tr("This provider could not be loaded.")}
      </p>
    );
  const plan = id === "claude" && (
    <Group title={tr("Plan")} extra={<Out href={CLAUDE_USAGE}>{tr("Open claude.ai")}</Out>}>
      <div className="pad">
        <PlanUsage limits={limits} />
      </div>
    </Group>
  );
  if (!connected || (cli ? !conn : !detail)) return <ListSkeleton title={cli ? tr("Logins") : tr("Keys")} plan={plan} />;
  if (id === "claude")
    return (
      <>
        <Accounts conn={conn!} detail={null} onGone={onGone} />
        {plan}
        <Models models={MODELS.map((m) => ({ id: m.id, name: m.label, pick: m.id }))} {...stars} />
      </>
    );
  const known = new Map(detail?.models.map((m) => [m.id, m]));
  const models: CatalogModel[] = conn ? conn.models.map((m) => ({ ...known.get(m.id), ...m })) : detail!.models;
  return (
    <>
      {conn?.kind === "local" ? (
        <Local conn={conn} onGone={onGone} />
      ) : conn ? (
        <Accounts conn={conn} detail={detail} onGone={onGone} />
      ) : (
        <Group>{detail!.usable ? <KeyForm detail={detail!} onSaved={() => {}} /> : <Line name={tr("Not supported yet.")}>{detail!.doc && <Out href={detail!.doc}>{tr("Website")}</Out>}</Line>}</Group>
      )}
      {(conn?.chatOnly || conn?.note) && (
        <Group>
          {conn.chatOnly && <Line name={tr("Chat only")} sub={tr("No files, no apps, no commands.")} pre={<Icon n="chat" size={20} />} />}
          {conn.note && (
            <div className="set-r note">
              <Icon n="ask" size={20} />
              <p>{conn.note}</p>
            </div>
          )}
        </Group>
      )}
      {models.length > 0 && <Models models={models.map((m) => ({ ...m, pick: apiModelId(id, m.id) }))} {...(conn ? stars : {})} />}
    </>
  );
}

// One block per connected provider. A program that was only found has no usage here.
export function ProviderUsageBlocks({ limits }: Pick<SettingsProps, "limits">) {
  const { connected, claude, error } = useProviders();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const { five, week } = planLeft(limits[claude?.defaultAccount ?? MAIN_ACCOUNT]);
  return (
    <>
      <Group title="Claude" extra={<Out href={CLAUDE_USAGE}>{tr("Open claude.ai")}</Out>}>
        <div className="ub-top">
          <UsageRing week={week} five={five} size={132} provider="claude" />
          <div>
            <PlanUsage limits={limits} />
          </div>
        </div>
      </Group>
      {connected?.map((c) => (
        <Group
          key={c.id}
          title={c.name}
          extra={
            <button
              type="button"
              className="ic s"
              aria-label={tr("Refresh {name}", { name: c.name })}
              disabled={busy[c.id]}
              onClick={async () => {
                setBusy((b) => ({ ...b, [c.id]: true }));
                await providerAction({ action: "refresh", id: c.id });
                setBusy((b) => ({ ...b, [c.id]: false }));
              }}
            >
              <Icon n="refresh" size={16} />
            </button>
          }
        >
          <div className="ub pad">
            <ProviderLogo id={c.id} />
            {busy[c.id] ? <span className="sk" style={{ width: 180 }} role="status" aria-label={tr("Refreshing")} /> : <div>{c.kind === "local" ? <small>{tr("Runs on this Mac")}</small> : <AccountUsages conn={c} />}</div>}
          </div>
          <Line name={tr("This app this month")}>
            <span className="stt num">{appUsage(c.app)}</span>
          </Line>
        </Group>
      ))}
      {!connected && !error && (
        <div className="grp" role="status" aria-label={tr("Loading providers")}>
          <span className="sk" style={{ display: "block", width: 90, margin: "6px 0 12px" }} />
          <div className="grp-b">
            <RowSkeleton n={2} />
          </div>
        </div>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
