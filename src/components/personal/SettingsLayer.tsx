"use client";

import React, { useEffect, useRef, useState } from "react";
import type { Limits } from "@/lib/claude-stream";
import { PhoneSettings } from "./PhoneSettings";
import { MAX_FREE_MODELS } from "@/lib/free-llm";
import { fmtTokens, type HudStats } from "@/lib/hud";
import { mix, paletteFor, type Palette, type PaletteId } from "@/lib/palettes";
import { SHOP_COUNTRIES, SHOP_CURRENCIES } from "@/lib/shop";
import { type Bot, type DeletedBot, type Me, type PersonalProject } from "@/lib/personal";
import type { ChatThread, RuntimeSettings } from "@/lib/types";
import { DeletedBots } from "./BotBin";
import { BotPic } from "./BotPic";
import { ChatFace, type Act } from "./Chat";
import { BACKDROPS } from "@/lib/backdrop";
import { LANGS, lang, mark, tr, type Lang } from "@/lib/i18n";
import { ColorPicker, OwnColor } from "./ColorPicker";
import { contextOf, tone } from "./Composer";
import { DEFAULT_UI, type UiPrefs } from "./prefs";
import { shortcut } from "./shortcuts";
import { Approvals } from "./SettingsApprovals";
import { Connectors } from "./SettingsConnectors";
import { ALL, ProviderUsageBlocks, Providers, type Opened } from "./SettingsProviders";
import { COLORS, Dialog, Group, Icon, Line, Meter, ProviderLogo, Seg, Switch, arrowKeys, connectorName, useOwnConnectors, type IconName, named } from "./ui";

export type Section = "Profile" | "Appearance" | "Bots" | "Providers" | "Usage" | "Connectors" | "Phone" | "Memory";
const SECTIONS: [Section, IconName][] = [[mark("Profile"), "user"], [mark("Appearance"), "eye"], [mark("Bots"), "bot"], [mark("Providers"), "spark"], [mark("Usage"), "usage"], [mark("Connectors"), "plug"], [mark("Phone"), "phone"], [mark("Memory"), "read"]];

export const MePic = ({ me }: { me: Me }) => (
  <span className="me-pic" aria-hidden="true" style={me.photo ? { backgroundImage: `url(${me.photo})` } : undefined}>
    {me.photo ? "" : me.name[0]?.toUpperCase() ?? <Icon n="user" size={16} />}
  </span>
);

const Mini = ({ p }: { p: Palette }) => (
  <span className="mini" style={{ "--mf": p.frame, "--ms": p.sheet, "--mh": p.sel, "--ml": mix(p.sheet, p.ink, 0.22), "--mu": p.me, "--mc": p.send, "--ma": p.accent, "--mi": p.input } as React.CSSProperties}>
    <span className="mn">
      <i />
      <i />
      <i />
    </span>
    <span className="mw">
      <i className="u" />
      <i />
      <i className="a" />
      <i className="c" />
    </span>
  </span>
);

// A photo becomes a square of 160 px, so it stays small in the state file.
async function toPhoto(f: File): Promise<string> {
  const img = await createImageBitmap(f);
  const c = document.createElement("canvas");
  c.width = c.height = 160;
  const s = Math.min(img.width, img.height);
  c.getContext("2d")!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 160, 160);
  return c.toDataURL("image/jpeg", 0.85);
}

// Settings the server may not know yet: a switch is only drawn when it sends the field.
interface ExtraSettings {
  autoSwitch: boolean; // go on with another model when the plan is almost used up
  keepAwake: boolean; // no sleep while bots work
  memoryPaused: boolean; // bots read and save no memory
  language: Lang;
  shopCountry: string; // "" = the region of this Mac
  shopCurrency: string; // "" = the one of that country
}
export interface SettingsProps {
  first: Section;
  firstProvider?: Opened; // open this page of Providers at once
  firstConnector?: string; // the same for Connectors
  bin: DeletedBot[];
  onDeleteBot: (b: Bot) => void;
  onSetup: () => void;
  code?: boolean; // Code mode has no memory
  me: Me;
  bots: Bot[];
  projects: PersonalProject[];
  onTasks?: () => void; // there is no Tasks screen without bots
  memory: string;
  act: Act;
  ui: UiPrefs;
  setUi: (u: UiPrefs) => void;
  engineOk: boolean | null;
  limits: Record<string, Limits>; // per Claude login
  threads: ChatThread[];
  stats: Record<string, HudStats>;
  limit: string;
  freeModels: string[] | null; // null: FreeLLMAPI is off
  onSaveFreeModels: (m: string[]) => Promise<string | null>;
  settings?: RuntimeSettings;
  onSettings?: (s: Partial<ExtraSettings & RuntimeSettings>) => Promise<string | null>;
  onMemory?: () => void; // Memory has its own screen, but not in a window with one chat
  onEditBot: (id: string) => void;
  onClose: () => void;
}

const LEAVE_MS = 180; // as long as .st-dlg.out in personal.css

export function SettingsLayer(p: SettingsProps) {
  useOwnConnectors(); // names of the owner' own servers, for the bot list
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const sections = SECTIONS.filter(([n]) => !((p.code || !p.onMemory) && n === "Memory"));
  const [sec, setSec] = useState<Section>(p.code && p.first === "Memory" ? "Profile" : p.first);
  const [path, setPath] = useState<Opened[]>(p.firstProvider ? [p.firstProvider] : []); // what is open on the Providers page: the full list, a provider, or one after the other
  const provider = path.at(-1) ?? null;
  const [back] = useState(() => document.activeElement as HTMLElement | null); // read before the dialog takes focus, also when effects run twice
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>("[aria-current=true]")?.focus();
    return () => back?.focus?.();
  }, [back]);
  useEffect(() => void ref.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "center" }), [sec]);
  const closing = useRef(false);
  const close = (then?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    (document.activeElement as HTMLElement | null)?.blur(); // saves a field that is still open
    ref.current?.classList.add("out");
    setTimeout(() => (p.onClose(), then?.()), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : LEAVE_MS);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (shortcut(e) !== "usage" || document.querySelectorAll("dialog[open]").length > 1) return;
      e.preventDefault();
      if (e.repeat) return;
      if (sec === "Usage") return close();
      setPath([]);
      setSec("Usage");
      body.current?.scrollTo(0, 0);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [sec]);
  const open = (to: Opened | null) => {
    setPath((was) => (to ? [...was, to] : was.slice(0, -1)));
    body.current?.scrollTo(0, 0);
    setTimeout(() => ref.current?.querySelector<HTMLElement>(to ? ".st-back" : ".find input")?.focus({ preventScroll: true }));
  };
  return (
    <dialog
      ref={ref}
      className="st-dlg"
      aria-label={tr("Settings")}
      onCancel={(e) => {
        if (e.target !== ref.current) return; // a file picker also sends "cancel"
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.target === ref.current && e.detail < 2 && close()} // the second click of a double click lands beside the dialog
    >
      <div className="stg">
        <nav className="stn" aria-label={tr("Settings")} onKeyDown={arrowKeys}>
          <span className="lab">{tr("Settings")}</span>
          {sections.map(([n, i]) => (
            <button key={n} type="button" className="row" aria-current={n === sec || undefined} onClick={() => n === "Memory" ? p.onMemory!() : (setSec(n), setPath([]), body.current?.scrollTo(0, 0))}>
              <Icon n={i} />
              <span className="t">{tr(n)}</span>
            </button>
          ))}
        </nav>
        <div className="stb" ref={body}>
          <div className="stw" key={sec + (provider?.id ?? "")}>
            <div className="sth">
              {provider && (
                <button type="button" className="ic st-back" aria-label={path.length > 1 ? tr("Back to all providers") : tr("Back to Providers")} onClick={() => open(null)}>
                  <Icon n="back" size={20} />
                </button>
              )}
              {provider && provider.id !== ALL.id && <ProviderLogo id={provider.id} />}
              <h2>{provider ? (provider.id === ALL.id ? tr(provider.name) : provider.name) : tr(sec)}</h2>
            </div>
            {sec === "Profile" && <Profile {...p} />}
            {sec === "Appearance" && <Appearance {...p} />}
            {sec === "Bots" && (
              <>
                <Group>
                  {p.bots.map((b) => (
                    <Line key={b.id} name={b.name} pre={<BotPic bot={b} size={34} />} sub={[b.connectors.map(connectorName).join(", ") || tr("No connectors"), b.rules?.trim() && tr("Own rules")].filter(Boolean).join(" · ")}>
                      <button type="button" className="btn q" aria-label={tr("Edit {name}", { name: b.name })} onClick={() => close(() => p.onEditBot(b.id))}>
                        {tr("Edit")}
                      </button>
                      <button type="button" className="ic s" aria-label={tr("Delete {name}", { name: b.name })} title={tr("Delete bot")} onClick={() => p.onDeleteBot(b)}>
                        <Icon n="trash" size={16} />
                      </button>
                    </Line>
                  ))}
                </Group>
                <DeletedBots bin={p.bin} act={p.act} />
                <Group>
                  <button type="button" className="set-r go" onClick={() => close(p.onSetup)}>
                    <Icon n="spark" size={20} />
                    <span className="g">
                      <b>{tr("Help with setup")}</b>
                    </span>
                    <Icon n="right" size={16} />
                  </button>
                </Group>
                <ServerSwitch {...p} field="keepAwake" name={tr("Keep this Mac awake while bots work")} />
                <Approvals onTasks={p.onTasks && (() => close(p.onTasks))} />
                <InstalledSkills />
              </>
            )}
            {sec === "Providers" && (
              <>
                <Providers {...p} open={provider} onOpen={open} />
                {!provider && p.freeModels && <FreeModels {...p} />}
              </>
            )}
            {sec === "Usage" && <Usage {...p} />}
            {sec === "Connectors" && <Connectors {...p} />}
            {sec === "Phone" && <PhoneSettings />}
          </div>
        </div>
      </div>
      <button type="button" className="ic stx" aria-label={tr("Close settings")} onClick={() => close()}>
        <Icon n="x" />
      </button>
    </dialog>
  );
}

function ServerSwitch({ settings, onSettings, field, name }: SettingsProps & { field: keyof ExtraSettings; name: string }) {
  const value = (settings as Partial<ExtraSettings> | undefined)?.[field];
  if (typeof value !== "boolean" || !onSettings) return null;
  return (
    <Group>
      <Line name={name}>
        <Switch on={value} label={name} onChange={(on) => void onSettings({ [field]: on })} />
      </Line>
    </Group>
  );
}

function InstalledSkills() {
  const [skills, setSkills] = useState<{ name: string; description: string }[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const fetched = useRef(false);
  const load = () => {
    if (fetched.current) return;
    fetched.current = true;
    setLoading(true);
    setErr("");
    fetch("/api/workspace")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setSkills(Array.isArray(d.skills) ? d.skills : []))
      .catch(() => {
        fetched.current = false;
        setErr(tr("Could not load installed skills."));
      })
      .finally(() => setLoading(false));
  };
  return (
    <details className="adv" onToggle={(e) => e.currentTarget.open && load()}>
      <summary>
        <span>{tr("Installed skills")}</span>
        <Icon n="right" size={14} />
      </summary>
      <div className="adv-b">
        {loading && (
          <div className="adv-list" role="status" aria-label={tr("Loading installed skills")}>
            {[38, 52, 44].map((w, i) => (
              <div key={w} className="adv-item" aria-hidden="true">
                <span className="sk" style={{ width: `${w}%`, height: 13, margin: "3px 0" }} />
                <span className="sk" style={{ width: `${74 + (i % 2) * 14}%`, height: 11, margin: "3px 0" }} />
              </div>
            ))}
          </div>
        )}
        {!loading && err && (
          <p className="err" role="alert">
            {err}
          </p>
        )}
        {!loading && !err && skills && skills.length === 0 && <p className="done">{tr("No skills installed")}</p>}
        {!loading && !err && skills && skills.length > 0 && (
          <div className="adv-list">
            {skills.map((s) => (
              <div key={s.name} className="adv-item">
                <b className="t">{s.name}</b>
                {s.description && <small className="t">{s.description}</small>}
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

function Language({ onSettings }: SettingsProps) {
  if (!onSettings) return null;
  return (
    <Group>
      <Line name={tr("App language")}>
        <select className="in" aria-label={tr("App language")} value={lang()} onChange={(e) => void onSettings({ language: e.target.value as Lang })}>
          {LANGS.map(([id, name]) => (
            <option key={id} value={id} lang={id}>
              {name}
            </option>
          ))}
        </select>
      </Line>
    </Group>
  );
}

function Shopping({ settings, onSettings }: SettingsProps) {
  const now = (settings ?? {}) as Partial<ExtraSettings>;
  if (!onSettings) return null;
  const pick = (field: "shopCountry" | "shopCurrency", name: string, auto: string, options: (readonly [string, string])[]) => (
    <Line name={name}>
      <select className="in" aria-label={name} value={now[field] ?? ""} onChange={(e) => void onSettings({ [field]: e.target.value })}>
        <option value="">{auto}</option>
        {options.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
    </Line>
  );
  return (
    <Group title={tr("Shopping")}>
      {pick("shopCountry", tr("Country"), tr("Same as this Mac"), SHOP_COUNTRIES.map((c) => [c[0], tr(c[1])]))}
      {pick("shopCurrency", tr("Currency"), tr("Same as the country"), SHOP_CURRENCIES.map((c) => [c, c]))}
    </Group>
  );
}

const SHORTCUT_LIST = [["⌘N", mark("New chat")], ["⌘K", mark("Search")], ["⌘B", mark("Sidebar")], ["⌘⌥B", mark("Side panel")], ["⌘U", mark("Usage")], ["⌘,", mark("Appearance")]];

function YourChats({ act }: { act: SettingsProps["act"] }) {
  const [said, setSaid] = useState("");
  const [ask, setAsk] = useState(false);
  return (
    <Group title={tr("Your chats")}>
      <Line name={tr("Export")}>
        <button type="button" className="btn q" onClick={async () => { const r = await act({ action: "chat.export" }); setSaid(r.error ?? tr("Saved in Downloads")); }}>
          {tr("Export")}
        </button>
      </Line>
      <Line name={tr("Delete all chats")}>
        <button type="button" className="btn q" onClick={() => setAsk(true)}>
          {tr("Delete")}
        </button>
      </Line>
      {said && <p className="src pad" role="status">{said}</p>}
      {ask && (
        <Dialog title={tr("Delete all chats")} ok={tr("Delete")} bad onClose={() => setAsk(false)} run={async () => (await act({ action: "chat.deleteAll" })).error ?? null}>
          <p>{tr("This cannot be undone.")}</p>
        </Dialog>
      )}
    </Group>
  );
}

function Profile(p: SettingsProps) {
  const { me, act } = p;
  const file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = (x: Partial<Me>) => act({ action: "me.save", ...x });
  const text = (k: "name" | "call", label: string) => (
    <Line name={label}>
      <input className="in" aria-label={label} placeholder={k === "call" ? me.name || tr("Your name") : tr("Your name")} defaultValue={me[k]} maxLength={24} onBlur={(e) => (e.target.value.trim() ? e.target.value !== me[k] && save({ [k]: e.target.value }) : (e.target.value = me[k]))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
    </Line>
  );
  return (
    <>
      <Group>
        <div className="set-r">
          {busy ? <span className="me-pic sk" style={{ margin: 0 }} role="status" aria-label={tr("Uploading photo")} /> : <MePic me={me} />}
          <span className="g">
            <b>{tr("Photo")}</b>
          </span>
          {me.photo && (
            <button type="button" className="btn q" disabled={busy} onClick={() => save({ photo: "" })}>
              {tr("Remove")}
            </button>
          )}
          <button type="button" className="btn q" disabled={busy} onClick={() => file.current?.click()}>
            {tr("Change")}
          </button>
          <input
            ref={file}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setErr("");
              setBusy(true);
              try {
                const photo = await toPhoto(f).catch(() => null);
                if (photo) {
                  const { error } = await save({ photo });
                  if (error) setErr(error);
                } else setErr(tr("This image could not be opened."));
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        {err && (
          <p className="err pad" role="alert">
            {err}
          </p>
        )}
        {text("name", tr("Name"))}
        {text("call", tr("Bots call me"))}
      </Group>
      <Group title={tr("Answers")}>
        <Line name={tr("Answer language")}>
          <Seg label={tr("Answer language")} options={[["match", tr("Match me")], ["nl", tr("Dutch")], ["en", tr("English")]]} value={me.lang} onChange={(lang) => save({ lang })} />
        </Line>
        <Line name={tr("Length")}>
          <Seg label={tr("Length")} options={[["short", tr("Short")], ["normal", tr("Normal")], ["detailed", tr("Detailed")]]} value={me.length} onChange={(length) => save({ length })} />
        </Line>
      </Group>
      <Language {...p} />
      <Shopping {...p} />
      <YourChats act={act} />
      <Group title={tr("Shortcuts")}>
        {SHORTCUT_LIST.map(([keys, name]) => (
          <Line key={keys} name={tr(name)}>
            <kbd>{keys}</kbd>
          </Line>
        ))}
      </Group>
      <Group title={tr("About me")}>
        <textarea className="in bare" rows={5} aria-label={tr("About me")} placeholder={tr("School, work, what you like")} defaultValue={me.about} maxLength={2000} onBlur={(e) => e.target.value !== me.about && save({ about: e.target.value })} />
      </Group>
    </>
  );
}

// The ids stay as they are, because they are saved.
const THEMES: [PaletteId, string][] = [["mono", mark("Default")], ["rose", mark("Rose")], ["grove", mark("Grove")], ["ocean", mark("Ocean")], ["ember", mark("Ember")], ["iris", mark("Iris")], ["classic", mark("Classic")], ["custom", mark("Your own")]];

const ACCENTS = [mark("Blue"), mark("Teal"), mark("Rust"), mark("Violet"), mark("Pink"), mark("Green")]; // the names of COLORS

function Appearance({ ui, setUi }: SettingsProps) {
  const set = (x: Partial<UiPrefs>) => setUi({ ...ui, ...x });
  // What the theme itself would use: picking exactly that (also Escape in the picker) is no own accent.
  const themeAccent = ui.palette === "custom" ? ui.custom.accent : paletteFor(ui.palette, ui.custom, ui.theme === "dark" ? "dark" : "light").accent;
  const accent = (ui.accentHex ?? themeAccent).toUpperCase();
  return (
    <>
      <Group title={tr("Theme")} extra={<Seg label={tr("Mode")} options={[["light", tr("Light")], ["dark", tr("Dark")], ["auto", tr("Auto")]]} value={ui.theme} onChange={(theme) => set({ theme })} />}>
        <div className="themes" role="group" aria-label={tr("Theme")}>
          {THEMES.map(([id, name]) => (
            <button key={id} type="button" aria-pressed={ui.palette === id} onClick={() => set({ palette: id })}>
              {ui.theme === "auto" ? (
                <span className="mini mix">
                  <Mini p={paletteFor(id, ui.custom, "light", ui.accentHex)} />
                  <Mini p={paletteFor(id, ui.custom, "dark", ui.accentHex)} />
                </span>
              ) : (
                <Mini p={paletteFor(id, ui.custom, ui.theme, ui.accentHex)} />
              )}
              {tr(name)}
            </button>
          ))}
        </div>
        <Line name={tr("Accent")}>
          <span className="swatches" role="group" aria-label={tr("Accent colours")}>
            {COLORS.map((c, i) => (
              <button key={c} type="button" style={{ background: c }} aria-label={tr(ACCENTS[i])} title={tr(ACCENTS[i])} aria-pressed={ui.accentHex?.toUpperCase() === c} onClick={() => set({ accentHex: c })} />
            ))}
          </span>
          <ColorPicker label={tr("Accent")} value={accent} onChange={(hex) => set({ accentHex: hex.toUpperCase() === themeAccent.toUpperCase() ? null : hex })} />
          {ui.accentHex && (
            <button type="button" className="btn q" onClick={() => set({ accentHex: null })}>
              {tr("Reset to theme")}
            </button>
          )}
        </Line>
        {ui.palette === "custom" && (
          <>
            {(["light", "dark"] as const).filter((m) => ui.theme === "auto" || ui.theme === m).map((m) => {
              const name = ui.theme !== "auto" ? tr("Background") : m === "light" ? tr("Background, light") : tr("Background, dark");
              return (
                <Line key={m} name={name}>
                  <ColorPicker label={name} value={ui.custom[m]} onChange={(hex) => set({ custom: { ...ui.custom, [m]: hex } })} />
                </Line>
              );
            })}
          </>
        )}
      </Group>
      <Group title={tr("Display")}>
        <Line name={tr("Contrast")}>
          <span className="stt num">{ui.contrast}%</span>
          <input type="range" className="rng" style={{ "--p": `${(ui.contrast - 100) * 2}%` } as React.CSSProperties} aria-label={tr("Contrast")} aria-valuetext={`${ui.contrast}%`} min={100} max={150} step={5} value={ui.contrast} onChange={(e) => set({ contrast: Number(e.target.value) })} />
        </Line>
        <Line name={tr("Chat text")}>
          <Seg label={tr("Chat text")} options={[["s", "S"], ["m", "M"], ["l", "L"]]} value={ui.size} onChange={(size) => set({ size })} />
        </Line>
        <Line name={tr("Chat background")}>
          <span className="swatches" role="group" aria-label={tr("Chat background")}>
            <OwnColor label={tr("Chat background")} value={ui.bg.startsWith("#") ? ui.bg : "#2563EB"} own={ui.bg.startsWith("#")} onChange={(bg) => set({ bg })} />
            {BACKDROPS.map(([id, name, c]) => (
              <button key={id} type="button" className={`bg-${id}`} style={c ? { background: `color-mix(in oklab, ${c} 32%, white)` } : undefined} aria-label={tr(name)} title={tr(name)} aria-pressed={ui.bg === id} onClick={() => set({ bg: id })}>
                {id === "bot" && <Icon n="bot" size={16} />}
              </button>
            ))}
          </span>
        </Line>
        <Line name={tr("Background moves")}>
          <Switch on={ui.bgMotion} label={tr("Background moves")} onChange={(bgMotion) => set({ bgMotion })} />
        </Line>
        <Line name={tr("Bots move")}>
          <Switch on={ui.motion} label={tr("Bots move")} onChange={(motion) => set({ motion })} />
        </Line>
      </Group>
      <button type="button" className="btn q" onClick={() => setUi(DEFAULT_UI)}>
        {tr("Reset appearance")}
      </button>
    </>
  );
}

function Usage(p: SettingsProps) {
  const { limits, threads, bots, stats, limit } = p;
  const chats = threads.flatMap((t) => {
    const c = contextOf(stats[t.id], limit);
    return c.used === null ? [] : [{ t, size: c.size!, used: c.used }];
  });
  return (
    <>
      <ServerSwitch {...p} field="autoSwitch" name={tr("Switch model when a limit is almost reached")} />
      <ProviderUsageBlocks limits={limits} />
      {chats.length > 0 && (
        <Group title={tr("Context per chat")}>
          {chats.sort((a, b) => b.used - a.used).slice(0, 8).map(({ t, size, used }) => (
            <div key={t.id} className="ub pad">
              <ChatFace thread={t} bots={bots} size={28} />
              <Meter label={named(t.title)} value={tr("{n} of {total}", { n: fmtTokens(stats[t.id].contextTokens!), total: fmtTokens(size) })} part={used / 100} color={tone(used)} />
            </div>
          ))}
        </Group>
      )}
    </>
  );
}

// Only when FreeLLMAPI has a key on the server.
function FreeModels({ freeModels, onSaveFreeModels }: SettingsProps) {
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const names = new FormData(e.currentTarget).getAll("model").map(String);
        setSaving(true);
        try {
          setStatus((await onSaveFreeModels(names).catch(() => tr("Saving failed."))) ?? tr("Saved"));
        } finally {
          setSaving(false);
        }
      }}
    >
      <Group title={tr("Free models")}>
        {Array.from({ length: MAX_FREE_MODELS }, (_, i) => (
          <Line key={i} name={tr("Model {n}", { n: i + 1 })}>
            <input className="in" name="model" aria-label={tr("Free model {n}", { n: i + 1 })} defaultValue={freeModels?.[i] ?? ""} />
          </Line>
        ))}
      </Group>
      <div className="acts">
        <button className="btn" disabled={saving}>
          {tr("Save")}
        </button>
        <span className="stt" role="status">
          {saving ? tr("Saving") : status}
        </span>
      </div>
    </form>
  );
}
