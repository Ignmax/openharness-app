import React, { useEffect, useRef, useState } from "react";
import type { ConnectorView, LocalConnector, RegistryEntry, RegistryHeader, SearchResponse } from "@/lib/connector-types";
import { tr } from "@/lib/i18n";
import { Back, change, errorText, headerValue, hostOf, post, useEscape, type Change } from "./ConnectorParts";
import { Dialog, Icon, Seg } from "./ui";

interface Draft {
  name: string;
  url: string;
  kind: "http" | "sse";
  headers?: RegistryHeader[];
}
const EMPTY: Draft = { name: "", url: "", kind: "http" };

// Everything outside the catalog: a typed address, the public MCP registry, and the programs this Mac may run.
export function OwnServer({ local, query: first, onBack, onAdded }: { local: LocalConnector[]; query: string; onBack: () => void; onAdded: (id: ConnectorView["id"]) => void }) {
  const [query, setQuery] = useState(first);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [program, setProgram] = useState<LocalConnector | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const form = useRef<HTMLFormElement>(null);
  useEscape(onBack);
  const add = async (body: Change) => {
    const { data, error } = await change(body);
    if (data) onAdded(data.id as ConnectorView["id"]);
    return error;
  };
  const secret = (h: RegistryHeader) => h.secret || /\{/.test(h.value);

  return (
    <div className="cn-root cn-page">
      <Back label={tr("All connectors")} onClick={onBack} />
      <div className="cn-head">
        <div>
          <h3>{tr("Own server")}</h3>
        </div>
      </div>

      <section className="cn-sec">
        <h3>{tr("Search the public list")}</h3>
        <Registry
          query={query}
          onQuery={setQuery}
          onPick={(e, r) => {
            setErr("");
            setDraft({ name: e.name.slice(0, 40), url: r.url, kind: r.kind, headers: r.headers });
            requestAnimationFrame(() => {
              form.current?.scrollIntoView({ block: "center" });
              form.current?.querySelector<HTMLElement>("input[type=password],button")?.focus({ preventScroll: true });
            });
          }}
        />
      </section>

      <section className="cn-sec">
        <h3>{tr("Type an address")}</h3>
        <form
          ref={form}
          key={draft.url}
          noValidate
          className="cn-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const f = new FormData(e.currentTarget);
            const text = (k: string) => String(f.get(k) ?? "").trim();
            const missing = [...e.currentTarget.querySelectorAll<HTMLInputElement>("input[required]")].find((i) => !i.value.trim());
            if (missing) {
              setErr(tr("{name} is empty.", { name: String(missing.closest("label")?.firstChild?.textContent) }));
              return missing.focus();
            }
            const fields = draft.headers ? draft.headers.map((h) => [h.name, h.value, text(`h:${h.name}`)]) : [[text("header"), "", text("token")]];
            const headers = Object.fromEntries(fields.map(([n, template, typed]) => [n, headerValue(n, template, typed)]).filter(([n, v]) => n && v));
            setBusy(true);
            setErr("");
            const error = await add({ action: "add", kind: draft.kind, name: text("name"), url: text("url"), headers });
            setBusy(false);
            if (error) setErr(error);
          }}
        >
          <label>
            {tr("Name")}
            <input name="name" defaultValue={draft.name} maxLength={40} required autoComplete="off" />
          </label>
          <label>
            {tr("Address")}
            <input name="url" type="url" defaultValue={draft.url} placeholder="https://" required autoComplete="off" spellCheck={false} />
          </label>
          {draft.headers ? (
            draft.headers.map((h) => (
              <label key={h.name}>
                {h.name}
                <input name={`h:${h.name}`} type={secret(h) ? "password" : "text"} defaultValue={secret(h) ? "" : h.value} placeholder={h.value || h.description.slice(0, 80)} required={h.required} autoComplete="off" spellCheck={false} />
              </label>
            ))
          ) : (
            <label>
              {tr("Key, if it needs one")}
              <input name="token" type="password" autoComplete="off" spellCheck={false} />
            </label>
          )}
          <details className="cn-more">
            <summary>
              {tr("Technical")}
              <Icon n="right" size={14} />
            </summary>
            <div>
              <Seg label={tr("Connection type")} options={[["http", "HTTP"], ["sse", "SSE"]]} value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} />
              {!draft.headers && (
                <label>
                  {tr("Header name")}
                  <input name="header" defaultValue="Authorization" required autoComplete="off" spellCheck={false} />
                </label>
              )}
            </div>
          </details>
          {err && (
            <p className="cn-err" role="alert">
              {err}
            </p>
          )}
          <div className="cn-acts">
            <button className="btn" disabled={busy}>
              {busy ? tr("Adding") : tr("Add")}
            </button>
          </div>
        </form>
      </section>

      {local.length > 0 && (
        <section className="cn-sec">
          <h3>{tr("On this Mac")}</h3>
          <ul className="cn-res">
            {local.map((l) => (
              <li key={l.key}>
                <span className="g">
                  <b>{l.name}</b>
                </span>
                <button type="button" className="btn q" aria-label={tr("Add {name}", { name: l.name })} onClick={() => setProgram(l)}>
                  {tr("Add")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {program && (
        <Dialog title={tr("Run {name}?", { name: program.name })} ok={tr("Run it")} onClose={() => setProgram(null)} run={(f) => add({ action: "add", kind: "stdio", local: program.key, headers: Object.fromEntries(program.secrets.map((n) => [n, String(f.get(`h:${n}`)).trim()])), consent: true })}>
          <p className="own-note">{tr("This runs a program on your Mac:")}</p>
          <code className="own-cmd">{program.command}</code>
          {program.secrets.map((n) => (
            <label key={n}>
              {n}
              <input name={`h:${n}`} type="password" autoComplete="off" spellCheck={false} required />
            </label>
          ))}
        </Dialog>
      )}
    </div>
  );
}

function Registry({ query, onQuery, onPick }: { query: string; onQuery: (q: string) => void; onPick: (e: RegistryEntry, r: RegistryEntry["remotes"][number]) => void }) {
  const [list, setList] = useState<SearchResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const running = useRef<AbortController | null>(null);
  // A newer search stops the one before it, so a late answer can't overwrite it.
  const search = async (cursor?: string) => {
    running.current?.abort();
    const mine = (running.current = new AbortController());
    setBusy(true);
    setErr("");
    try {
      const found = await post<SearchResponse>({ action: "search", query: query.trim(), cursor }, mine.signal);
      if (!mine.signal.aborted) setList((old) => (cursor && old ? { results: [...old.results, ...found.results], nextCursor: found.nextCursor } : found));
    } catch (e) {
      if (!mine.signal.aborted) setErr(errorText(e));
    }
    if (!mine.signal.aborted) setBusy(false);
  };
  useEffect(() => {
    setList(null);
    setErr("");
    setBusy(!!query.trim());
    const t = query.trim() ? setTimeout(() => void search(), 350) : undefined;
    return () => {
      clearTimeout(t);
      running.current?.abort();
    };
  }, [query]);
  return (
    <>
      <div className="find">
        <Icon n="find" size={16} />
        <input type="search" aria-label={tr("Search the public list")} placeholder={tr("Search")} value={query} maxLength={100} onChange={(e) => onQuery(e.target.value)} autoComplete="off" onKeyDown={(e) => e.key === "Enter" && query.trim() && void search()} />
      </div>
      {(busy || !!list?.results.length) && (
        <ul className="cn-res" aria-busy={busy}>
          {list?.results.map((e, i) => {
            const r = e.remotes.find((x) => x.addable);
            const url = (r ?? e.remotes[0])?.url;
            return (
              <li key={`${e.id} ${i}`}>
                <span className="g">
                  <b>{e.name}</b>
                  <small className="two-l">{e.description}</small>
                  {url && <small>{hostOf(url)}</small>}
                  {!(e.addable && r) && <small>{e.reason || tr("This one can't be added here.")}</small>}
                </span>
                {e.addable && r && (
                  <button type="button" className="btn q" aria-label={tr("Use {name}", { name: e.name })} onClick={() => onPick(e, r)}>
                    {tr("Use")}
                  </button>
                )}
              </li>
            );
          })}
          {busy &&
            [70, 55, 62].map((w) => (
              <li key={w} aria-hidden="true">
                <span className="g">
                  <span className="sk" style={{ display: "block", width: `${w / 2}%` }} />
                  <span className="sk" style={{ display: "block", width: `${w}%`, height: 10 }} />
                </span>
              </li>
            ))}
        </ul>
      )}
      <span role="status" className="cn-p">
        {busy ? <span className="sr">{tr("Searching")}</span> : list && !list.results.length ? tr("Nothing found for “{text}”.", { text: query.trim() }) : ""}
      </span>
      {err && (
        <p className="cn-err" role="alert">
          {err}
        </p>
      )}
      {list?.nextCursor && !busy && (
        <button type="button" className="btn q" onClick={() => void search(list.nextCursor!)}>
          {tr("More")}
        </button>
      )}
    </>
  );
}
