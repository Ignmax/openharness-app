"use client";

// The list of all models follows T3 Code's model picker (MIT, see ASSETS_PROVENANCE.md), in the style of this app.
import React, { useState } from "react";
import type { AutoChoice } from "@/lib/auto-route";
import { AUTO, EFFORTS, MAX_FAVORITES, effortLabel, modelLabel, parseApiModel, type Pick } from "@/lib/models";
import { PERMISSION_MODES, type PermissionMode } from "@/lib/permission-modes";
import { mark, tr } from "@/lib/i18n";
import { accountsOf, canUse, choosePick, firstModels, modelGroups, pickProvider, planUsed, toggleFavorite, usable } from "./picker";
import { Icon, Logo, Menu, ProviderLogo, Seg, named } from "./ui";
import { connOf, useProviders } from "./useProviders";

export interface PickerProps {
  pick: Pick;
  mode: PermissionMode;
  favorites: string[];
  freeModels: string[]; // empty when this chat has to stay on Claude
  onPick: (p: Pick) => void;
  onMode: (m: PermissionMode) => void;
  onFavorites: (l: string[]) => void;
  claudeOnly?: boolean; // projects and connectors never leave Claude
  auto?: (text: string) => AutoChoice; // what Auto would take for this text
  text?: string; // what is in the chat bar now
  standard?: { of: string; save: (p: Pick) => void }; // the model this bot starts every new chat with
}
const Mark = ({ id }: { id: string }) => {
  const api = parseApiModel(id);
  if (api) return <ProviderLogo id={api.providerId} />;
  return id.startsWith("free:") ? <span className="lg no" aria-hidden="true">F</span> : <Logo id="claude" />;
};
const WORK: Record<string, string> = { "claude-opus-5-6": mark("Hard work"), "claude-sonnet-5-6": mark("Every day"), "claude-haiku-5-5": mark("Fast") };

// Only Claude takes an effort.
const claude = (model: string) => !model.startsWith("free:") && !model.startsWith("api:");

// Which key or login this chat uses. The first row follows the default of the provider, the others stay what they are.
function AccountChoice({ pick, onPick }: { pick: Pick; onPick: (p: Pick) => void }) {
  const conn = connOf(useProviders(), pickProvider(pick.model));
  if (!conn?.accounts.length) return null;
  const { list, now, several } = accountsOf(pick, conn);
  if (!several && now) return null;
  const { account, ...rest } = pick;
  return (
    <div className="mp-e mp-ac" role="group" aria-label={tr("Account")}>
      <span className="lab">{tr("Account")}</span>
      <button type="button" className="row" aria-pressed={!account} onClick={() => onPick(rest)}>
        <span className="t">{tr("Default")}</span>
        <small className="t">{named(conn.accounts.find((a) => a.id === conn.defaultAccount)?.name ?? "")}</small>
        {!account && <Icon n="ok" size={16} />}
      </button>
      {list
        .filter((a) => a.id !== conn.defaultAccount || a.id === account)
        .map((a) => (
          <button key={a.id} type="button" className="row" aria-pressed={account === a.id} disabled={!canUse(a)} onClick={() => onPick({ ...rest, account: a.id })}>
            <span className="t">{named(a.name)}</span>
            {!canUse(a) && <small>{tr("Needs attention")}</small>}
            {account === a.id && <Icon n="ok" size={16} />}
          </button>
        ))}
    </div>
  );
}

function Panel({ pick, mode, favorites, freeModels, claudeOnly, onPick, onMode, onFavorites, standard, next }: PickerProps & { next: AutoChoice | null }) {
  const [all, setAll] = useState(false);
  const [group, setGroup] = useState("fav");
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"chat" | "bot">("chat");
  const { connected, error } = useProviders(!claudeOnly);
  const groups = modelGroups(connected, freeModels, claudeOnly);
  const open = groups.find((g) => g.id === group); // none: favourites
  const names = new Map(groups.flatMap((g) => g.models.map((m) => [m.id, m.name] as const)));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const gone = (id: string) => id !== "auto" && !names.has(id); // a favourite this chat cannot use
  const loading = !claudeOnly && connected === null && !error;
  const list = !all
    ? firstModels(favorites, pick.model).filter((id) => !gone(id) || id === pick.model)
    : words.length
      ? groups.flatMap((g) => g.models.filter((m) => matches(`${m.name} ${m.id} ${g.name}`)).map((m) => m.id))
      : open
        ? open.models.map((m) => m.id)
        : favorites;
  const ready = list.filter((id) => !gone(id));
  const save = (p: Pick) => {
    onPick(p);
    if (scope === "bot") standard?.save(p);
  };
  // Choosing keeps the menu open, so the effort can follow at once.
  const choose = (id: string) => save(choosePick(pick, id));
  const row = (id: string) => {
    const fav = favorites.includes(id);
    const full = !fav && favorites.length >= MAX_FAVORITES;
    const name = id === "auto" ? tr("Auto") : (names.get(id) ?? modelLabel(id));
    const off = gone(id);
    const key = ready.indexOf(id) + 1;
    if (off && loading && id.startsWith("api:")) return <div key={id} className="row" aria-hidden="true"><span className="sk" /></div>;
    const about = id === "auto" ? (next ? tr("Now {model}", { model: modelLabel(next.model) }) : tr("Picks per message")) : off ? (id === pick.model ? tr("Account removed") : tr("Not in this chat")) : WORK[id] && tr(WORK[id]);
    return (
      <div key={id} className="mp-i">
        <button type="button" className="row" aria-pressed={pick.model === id} disabled={off} onClick={() => choose(id)}>
          {id === "auto" ? <Icon n="route" size={20} /> : <Mark id={id} />}
          <span className="t">{name}</span>
          {about && <small>{about}</small>}
          {pick.model === id ? <Icon n="ok" size={16} /> : key > 0 && key < 10 && <kbd className="num">⌘{key}</kbd>}
        </button>
        {all && (
          <button type="button" className={`ic s${fav ? " on" : ""}`} aria-pressed={fav} disabled={full} title={full ? tr("At most {n} favourites", { n: MAX_FAVORITES }) : undefined} aria-label={tr("{name} as favourite", { name })} onClick={() => onFavorites(toggleFavorite(favorites, id))}>
            <Icon n="star" size={16} />
          </button>
        )}
      </div>
    );
  };
  return (
    <div
      className="mp"
      onKeyDown={(e) => {
        const id = (e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key) ? ready[Number(e.key) - 1] : null;
        if (id) (e.preventDefault(), choose(id));
      }}
    >
      {all ? (
        <>
          <div className="mp-top">
            <button type="button" className="ic s" aria-label={tr("Back")} onClick={() => (setAll(false), setQ(""))}>
              <Icon n="back" size={16} />
            </button>
            <label className="mp-q">
              <Icon n="find" size={16} />
              <input autoFocus value={q} placeholder={tr("Search models")} aria-label={tr("Search models")} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && ready[0] && words.length > 0 && (e.preventDefault(), choose(ready[0]))} />
            </label>
          </div>
          <div className="mp-all">
            <div className="mp-r" role="group" aria-label={tr("Provider")}>
              {[{ id: "fav", name: tr("Favourites"), logo: "" }, ...groups].map((g) => (
                <button key={g.id} type="button" aria-label={g.name} title={g.name} aria-pressed={(open?.id ?? "fav") === g.id && !words.length} onClick={() => (setGroup(g.id), setQ(""))}>
                  {!g.logo ? <Icon n="star" size={20} /> : g.logo === "free" ? <Mark id="free:" /> : g.logo === "claude" ? <Logo id="claude" /> : <ProviderLogo id={g.logo} />}
                </button>
              ))}
              <i aria-hidden="true" style={{ transform: `translateY(${(open ? groups.indexOf(open) + 1 : 0) * 44}px)`, opacity: words.length ? 0 : 1 }} />
            </div>
            <div className="mp-l" role="group" aria-label={tr("Models")}>
              {list.map(row)}
              {!list.length && <p className="none">{words.length ? tr("Nothing found for “{text}”", { text: q.trim() }) : tr("No favourites yet")}</p>}
            </div>
          </div>
        </>
      ) : (
        <div className="mp-l first" role="group" aria-label={tr("Models")}>
          {list.map(row)}
          <button type="button" className="row" onClick={() => setAll(true)}>
            <Icon n="all" size={20} />
            <span className="t">{tr("All models")}</span>
            <Icon n="right" size={14} />
          </button>
        </div>
      )}
      {next && planUsed(next.reason) && pick.model === "auto" && <p className="mp-n" role="status">{tr("Your plan {n}% used, so Auto takes {model}", { n: planUsed(next.reason)!, model: modelLabel(next.model) })}</p>}
      <AccountChoice pick={pick} onPick={save} />
      {claude(pick.model) && (
        <div className="mp-e">
          <span className="lab">{tr("Effort")}</span>
          <Seg label={tr("Effort")} options={[["auto", tr("Auto")], ...EFFORTS.map((e) => [e.id, tr(e.label)] as [Pick["effort"], string])]} value={pick.effort} onChange={(effort) => save({ ...pick, effort })} />
        </div>
      )}
      {standard && (
        <div className="mp-e">
          <span className="lab">{tr("Applies to")}</span>
          <Seg label={tr("Applies to")} options={[["chat", tr("This chat")], ["bot", tr("Every new chat with {name}", { name: standard.of })]]} value={scope} onChange={(s) => (setScope(s), s === "bot" && standard.save(pick))} />
        </div>
      )}
      <div className="mp-e">
        <span className="lab">{tr("Permissions")}</span>
        <Seg label={tr("Permissions")} options={PERMISSION_MODES.map((m) => [m.id, tr(m.label)])} value={mode} onChange={onMode} />
        <small role="status">{tr(PERMISSION_MODES.find((m) => m.id === mode)!.hint)}</small>
      </div>
    </div>
  );
}

export function ModelPicker(p: PickerProps) {
  const providers = useProviders(); // also for Claude: it can have several logins
  const { connected } = providers;
  const pick = usable(p.pick.model, null, p.freeModels, p.claudeOnly) ? p.pick : AUTO;
  const api = parseApiModel(pick.model);
  const next = pick.model === "auto" && p.text && p.auto ? p.auto(p.text) : null;
  const name = (api && connected?.find((c) => c.id === api.providerId)?.models.find((m) => m.id === api.modelId)?.name) || (pick.model === "auto" ? tr("Auto") : modelLabel(pick.model));
  const effort = pick.effort === "auto" || !claude(pick.model) ? "" : tr(effortLabel(pick.effort)); // only when the owner chose it
  const conn = connOf(providers, pickProvider(pick.model));
  const acc = conn?.accounts.length ? accountsOf(pick, conn) : null;
  // The server does not take another one by itself, so the chip does not say Auto either.
  const removed = acc ? !acc.now : !!api && !!connected && !conn;
  const account = removed ? tr("Account removed") : acc?.several ? named(acc.now!.name) : "";
  const mode = tr(PERMISSION_MODES.find((m) => m.id === p.mode)!.label);
  return (
    <Menu
      className="chip mp-c"
      width={380}
      label={tr("Model: {list}", { list: [name, account, next && modelLabel(next.model), effort, mode].filter(Boolean).join(", ") })}
      face={
        <>
          {pick.model === "auto" ? <Icon n="route" /> : <Mark id={pick.model} />}
          <b className="t">{name}</b>
          {account && <span className={`t mp-a${removed ? " gone" : ""}`}>{account}</span>}
          {next && <span className="mp-x">{modelLabel(next.model)}</span>}
          {effort && <span className="mp-x">{effort}</span>}
          <Icon n="down" size={12} />
          {(p.mode === "fullAccess" || p.mode === "bypass") && <span className="mp-w"><Icon n="open" size={15} /></span>}
        </>
      }
    >
      {() => <Panel {...p} pick={pick} next={next} />}
    </Menu>
  );
}
