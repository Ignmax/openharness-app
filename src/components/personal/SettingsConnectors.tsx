import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { BUILTIN, builtinMatches, CATALOG, CATEGORIES, catalogEntry, RECOMMENDED, searchCatalog, type CatalogEntry, type Category } from "@/lib/connector-catalog";
import type { ConnectorView } from "@/lib/connector-types";
import { CONNECTORS, type Bot, type BuiltinConnector, type ConnectorId } from "@/lib/personal";
import { mark, tr } from "@/lib/i18n";
import { Connect } from "./ConnectorConnect";
import { BuiltinDetail, OwnDetail } from "./ConnectorDetail";
import { OwnServer } from "./ConnectorOwn";
import { BotRow, ConLogo, hostOf, statusOf, StatusMark, useOnline, type Status } from "./ConnectorParts";
import { MOVE } from "./motion";
import type { SettingsProps } from "./SettingsLayer";
import { Icon, loadOwnConnectors, useOwnConnectors, named } from "./ui";

type View = { at: "list" } | { at: "builtin"; id: BuiltinConnector } | { at: "own"; id: string; check?: boolean } | { at: "connect"; entry: CatalogEntry } | { at: "advanced"; query: string };
interface Item {
  key: string; // a catalog entry keeps its key when it becomes connected, so its row can move
  name: string;
  line: string;
  logo: React.ReactNode;
  bots: Bot[];
  status?: Status; // none: not connected
  open: View;
}

// The page of one connector, by the key of its row.
const pageOf = (key?: string): View => {
  const entry = catalogEntry(key);
  return !key ? { at: "list" } : entry ? { at: "connect", entry } : CONNECTORS.some((c) => c.id === key) ? { at: "builtin", id: key as BuiltinConnector } : { at: "own", id: key };
};

export function Connectors({ bots, act, firstConnector }: SettingsProps) {
  const data = useOwnConnectors();
  const online = useOnline();
  const [failed, setFailed] = useState(false);
  const [vaultClosed, setVaultClosed] = useState(false);
  const [vaultGone, setVaultGone] = useState(false);
  const [view, setView] = useState<View>(() => pageOf(firstConnector));
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "all">("all");
  const [held, setHeld] = useState<string | null>(null); // just connected: drawn in its old place first, then it moves
  const root = useRef<HTMLDivElement>(null);
  const from = useRef<{ key: string; top: number } | null>(null);
  const remembered = useRef<Partial<Record<ConnectorId, string[]>>>({});
  const busyRef = useRef(false); // state lags a render; this stops a second click right away
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = () => {
    setFailed(false);
    loadOwnConnectors().catch(() => setFailed(true));
  };
  useEffect(load, []); // fresh every time this page opens
  // macOS can keep Documents closed, and then the Obsidian connector finds nothing.
  useEffect(() => {
    fetch("/api/engine")
      .then((r) => r.json())
      .then((d) => setVaultClosed(d.vault?.state === "denied"))
      .catch(() => {});
    fetch("/api/notes?exists")
      .then((r) => r.json())
      .then((d) => setVaultGone(d.exists === false))
      .catch(() => {});
  }, []);

  const locked = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr("");
    try {
      await work();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  // False stops the loop: the failure is shown, the rest is left as it was.
  const save = async (b: Bot, connectors: string[]) => {
    const { error } = await act({ action: "bot.save", id: b.id, connectors });
    if (error) setErr(error);
    return !error;
  };
  const toggleConnector = (id: ConnectorId, next: boolean) =>
    locked(async () => {
      if (!next) {
        const active = bots.filter((b) => b.connectors.includes(id));
        remembered.current[id] = active.map((b) => b.id);
        for (const b of active) if (!(await save(b, b.connectors.filter((x) => x !== id)))) return;
        return;
      }
      const saved = remembered.current[id]?.filter((bid) => bots.some((b) => b.id === bid)) ?? [];
      for (const bid of saved.length ? saved : bots.slice(0, 1).map((b) => b.id)) {
        const b = bots.find((x) => x.id === bid);
        if (b && !b.connectors.includes(id) && !(await save(b, [...b.connectors, id]))) return;
      }
    });
  const toggleBot = (id: ConnectorId, b: Bot) => void locked(async () => void (await save(b, b.connectors.includes(id) ? b.connectors.filter((x) => x !== id) : [...b.connectors, id])));

  // === going into a page and back: same scroll, focus on the row it came from ===
  const scroller = () => root.current?.closest<HTMLElement>(".stb");
  const open = (to: View, key: string) => {
    from.current = { key, top: scroller()?.scrollTop ?? 0 };
    setErr("");
    setView(to);
  };
  const back = (moved?: string) => {
    if (moved) setHeld(moved);
    setErr("");
    setView({ at: "list" });
  };
  const at = view.at + ("id" in view ? view.id : "");
  const seen = useRef(at);
  useLayoutEffect(() => {
    if (seen.current === at) return;
    seen.current = at;
    if (view.at !== "list") {
      scroller()?.scrollTo(0, 0);
      if (view.at !== "connect") root.current?.querySelector<HTMLElement>(".cn-back")?.focus({ preventScroll: true });
      return;
    }
    scroller()?.scrollTo(0, from.current?.top ?? 0);
    const rows = [...(root.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])];
    (rows.find((r) => r.dataset.key === from.current?.key) ?? root.current?.querySelector<HTMLElement>(".find input"))?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    if (!held || view.at !== "list") return;
    const t = setTimeout(() => {
      setHeld(null);
      requestAnimationFrame(() => {
        const row = [...(root.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])].find((r) => r.dataset.key === held);
        row?.focus({ preventScroll: true });
        scroller()?.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      });
    }, 260);
    return () => clearTimeout(t);
  }, [held, view.at]);

  // === the rows ===
  const own = data?.connectors ?? [];
  const usedBy = (id: ConnectorId) => bots.filter((b) => b.connectors.includes(id));
  const builtinStatus = (id: BuiltinConnector): Status | undefined => {
    if (!usedBy(id).length) return undefined;
    if (id === "obsidian" && vaultClosed) return { text: mark("Blocked"), tone: "bad", icon: "warn", why: tr("macOS keeps your vault closed. Allow OpenHarness under Files and Folders.") };
    if (id === "obsidian" && vaultGone) return { text: mark("No vault"), tone: "warn", icon: "warn", why: tr("There is no Obsidian Vault folder in Documents.") };
    return { text: mark("On"), tone: "on", icon: "ok" };
  };
  const ofBuiltin = (c: (typeof CONNECTORS)[number]): Item => ({ key: c.id, name: c.name, line: builtinStatus(c.id)?.why ?? tr(c.why), logo: <ConLogo builtin={c.id} name={c.name} />, bots: usedBy(c.id), status: builtinStatus(c.id), open: { at: "builtin", id: c.id } });
  const first = (s: ConnectorView) => own.find((x) => x.catalog === s.catalog)?.id === s.id;
  const ofOwn = (s: ConnectorView): Item => {
    const entry = catalogEntry(s.catalog);
    const status = statusOf(s);
    return { key: entry && first(s) ? entry.id : s.id, name: named(s.name), line: status.why ?? (entry ? tr(entry.line) : s.kind === "stdio" ? tr("Runs on this Mac") : hostOf(s.url)), logo: <ConLogo entry={entry} name={s.name} />, bots: usedBy(s.id), status, open: { at: "own", id: s.id } };
  };
  const ofEntry = (e: CatalogEntry): Item => ({ key: e.id, name: e.name, line: tr(e.line), logo: <ConLogo entry={e} name={e.name} />, bots: [], open: { at: "connect", entry: e } });

  const has = (id: string) => own.some((s) => s.catalog === id) && held !== id;
  const connected = [...own.filter((s) => s.catalog !== held || !held).map(ofOwn), ...CONNECTORS.filter((c) => usedBy(c.id).length).map(ofBuiltin)];
  // Without the list of what is connected, an app could be connected twice: then only the built-in ones are offered.
  const catalog = data ? CATALOG : [];
  const recommended = RECOMMENDED.filter((id) => data && !has(id)).map((id) => ofEntry(catalogEntry(id)!));
  const fits = (c: Category) => category === "all" || category === c;
  const browse = [
    ...CONNECTORS.filter((c) => !usedBy(c.id).length && fits(BUILTIN[c.id].category)).map(ofBuiltin),
    ...catalog.filter((e) => !has(e.id) && fits(e.category) && (category !== "all" || !RECOMMENDED.includes(e.id))).map(ofEntry),
  ];

  const q = query.trim();
  const search = searchCatalog(q);
  const low = q.toLowerCase();
  const found = q ? [...connected.filter((i) => i.name.toLowerCase().includes(low)), ...CONNECTORS.filter((c) => builtinMatches(c.id, c.name, q)).map(ofBuiltin), ...search.entries.filter((e) => catalog.includes(e)).map((e) => (has(e.id) ? ofOwn(own.find((s) => s.catalog === e.id)!) : ofEntry(e)))].filter((i, n, l) => l.findIndex((x) => x.key === i.key) === n) : [];

  const rows = (l: Item[]) => (
    <ul className="cn-list">
      {l.map((i) => (
        <Row key={i.key} i={i} moves={i.key === held || (!!data && i.key === from.current?.key)} onOpen={() => open(i.open, i.key)} />
      ))}
    </ul>
  );

  const shown = view.at === "own" ? own.find((s) => s.id === view.id) : undefined;
  if (view.at === "connect") return <div ref={root}><Connect entry={view.entry} bots={bots} botsBusy={busy} online={online} toggleBot={toggleBot} onBack={() => back()} onDone={() => back(view.entry.id)} /></div>;
  if (view.at === "advanced") return <div ref={root}><OwnServer local={data?.local ?? []} query={view.query} onBack={() => back()} onAdded={(id) => setView({ at: "own", id, check: true })} /></div>;
  if (view.at === "builtin") {
    const c = CONNECTORS.find((x) => x.id === view.id)!;
    return <div ref={root}><BuiltinDetail c={c} status={builtinStatus(c.id) ?? { text: mark("Not connected"), tone: "", icon: "plug" }} bots={bots} busy={busy} err={err} onSwitch={(on) => void toggleConnector(c.id, on)} toggleBot={toggleBot} onBack={() => back()} /></div>;
  }
  if (shown) {
    const removed = async () => {
      // The server took it from the bots already; saving them brings that into the app.
      for (const b of usedBy(shown.id)) if (!(await save(b, b.connectors.filter((x) => x !== shown.id)))) break;
      back();
    };
    return <div ref={root}><OwnDetail key={shown.id} s={shown} bots={bots} botsBusy={busy} botErr={err} online={online} toggleBot={toggleBot} checkNow={view.at === "own" && view.check} onBack={() => back()} onRemoved={removed} /></div>;
  }

  return (
    <div ref={root} className="cn-root">
      <div className="find">
        <Icon n="find" size={16} />
        <input type="search" value={query} placeholder={tr("Search connectors")} aria-label={tr("Search connectors")} autoComplete="off" spellCheck={false} maxLength={100} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <button type="button" className="ic s" aria-label={tr("Clear search")} onClick={(e) => (setQuery(""), e.currentTarget.closest(".find")?.querySelector("input")?.focus())}>
            <Icon n="x" size={14} />
          </button>
        )}
      </div>
      {!online && (
        <p className="cn-err warn" role="status">
          {tr("You are offline. You can look around; connecting works again when you are back.")}
        </p>
      )}
      {err && (
        <p className="cn-err" role="alert">
          {err}
        </p>
      )}
      {q ? (
        <section className="cn-group" aria-label={tr("Results")}>
          <span className="sr" role="status">
            {tr("{n} found", { n: found.length })}
          </span>
          {search.note && <p className="cn-note">{tr(search.note)}</p>}
          {found.length > 0 ? (
            rows(found)
          ) : (
            <div className="cn-none">
              {!search.note && <p>{tr("Nothing found for “{text}”.", { text: q })}</p>}
              <button type="button" className="btn" onClick={() => (setQuery(""), root.current?.querySelector<HTMLElement>(".find input")?.focus())}>
                {tr("Clear search")}
              </button>
              <button type="button" className="btn q" data-key="public" onClick={() => open({ at: "advanced", query: q }, "public")}>
                {tr("Search the public list")}
              </button>
            </div>
          )}
        </section>
      ) : (
        <>
          <section className="cn-group" aria-label={tr("Connected")}>
            <h3>{tr("Connected")}</h3>
            {failed && (
              <div className="cn-err cn-retry" role="alert">
                <span>{tr("Your own connectors could not be loaded.")}</span>
                <button type="button" className="btn q" onClick={load}>
                  {tr("Try again")}
                </button>
              </div>
            )}
            {connected.length > 0 && rows(connected)}
            {!data && !failed && <Skeleton />}
            {data && !connected.length && <p className="cn-none">{tr("Nothing connected yet. Pick one below.")}</p>}
          </section>
          {recommended.length > 0 && (
            <section className="cn-group" aria-label={tr("Recommended")}>
              <h3>{tr("Recommended")}</h3>
              {rows(recommended)}
            </section>
          )}
          <section className="cn-group" aria-label={tr("Browse")}>
            <h3>{tr("Browse")}</h3>
            <div className="cn-cats" role="group" aria-label={tr("Category")}>
              {CATEGORIES.map(([id, name]) => (
                <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)}>
                  {tr(name)}
                </button>
              ))}
            </div>
            {rows(browse)}
          </section>
          <button type="button" className="cn-adv" data-key="advanced" onClick={() => open({ at: "advanced", query: "" }, "advanced")}>
            <span>{tr("Advanced: own server")}</span>
            <Icon n="right" size={16} />
          </button>
        </>
      )}
    </div>
  );
}

const Row = ({ i, moves, onOpen }: { i: Item; moves: boolean; onOpen: () => void }) => (
  <motion.li layoutId={moves ? `cn-${i.key}` : undefined} transition={MOVE.list} className={moves ? "moves" : undefined}>
    <button type="button" className="cn-row" data-key={i.key} onClick={onOpen}>
      {i.logo}
      <span className="g">
        <b>{i.name}</b>
        <small>{i.line}</small>
      </span>
      <BotRow bots={i.bots} />
      {i.status ? (
        <StatusMark s={i.status} />
      ) : (
        <span className="cn-st off">
          <Icon n="plus" size={14} />
          <span aria-hidden="true">{tr("Connect")}</span>
          <span className="sr">{tr("Not connected")}</span>
        </span>
      )}
      <Icon n="right" size={16} />
    </button>
  </motion.li>
);

const Skeleton = () => (
  <div role="status" aria-label={tr("Loading your connectors")} className="cn-list">
    {[96, 74].map((w) => (
      <div key={w} className="cn-row" aria-hidden="true">
        <span className="sk cn-logo" />
        <span className="g">
          <span className="sk" style={{ width: w }} />
          <span className="sk" style={{ width: w * 1.8, height: 10 }} />
        </span>
        <span className="sk" style={{ width: 72 }} />
      </div>
    ))}
  </div>
);
