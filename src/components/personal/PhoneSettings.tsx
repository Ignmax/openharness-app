"use client";
// Phone access and the "keep awake" switch, button and chat command.
import { useEffect, useState } from "react";
import { tr } from "@/lib/i18n";
import { Group, Icon, Line, Switch } from "./ui";

type Awake = { on: boolean; manual: boolean; phone: boolean };
const EVENT = "oh-awake";

async function call(url: string, body?: unknown) {
  const res = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

const setAwake = async (on: boolean) => dispatchEvent(new CustomEvent(EVENT, { detail: await call("/api/awake", { on }) }));

/** `/awake`, `/awake off`, `/wakker uit`: handled here, never sent to a model. */
export function awakeCommand(text: string): boolean {
  const m = /^\/(?:awake|wakker)(?:\s+(on|off|aan|uit))?$/i.exec(text.trim());
  if (m) void setAwake(!/^(off|uit)$/i.test(m[1] ?? "")).catch(() => {});
  return !!m;
}

function useAwake() {
  const [awake, set] = useState<Awake | null>(null);
  useEffect(() => {
    const changed = (e: Event) => set((e as CustomEvent<Awake>).detail);
    addEventListener(EVENT, changed);
    call("/api/awake").then(set, () => {});
    return () => removeEventListener(EVENT, changed);
  }, []);
  return [awake, set] as const;
}

export function AwakePill({ style }: { style?: React.CSSProperties }) {
  const [awake] = useAwake();
  if (!awake) return null;
  const label = awake.on ? tr("Awake") : tr("May sleep");
  // With phone access on it stays awake whatever the switch says.
  return (
    <button type="button" className="pill sm awake-btn" style={style} aria-pressed={awake.manual || awake.phone} aria-label={`${tr("Keep this Mac awake")}: ${label}`} title={awake.phone ? tr("On because phone access is on") : tr("Keep this Mac awake")} disabled={awake.phone} onClick={() => void setAwake(!awake.manual).catch(() => {})}>
      <Icon n={awake.on ? "sun" : "moon"} size={15} />
      <span>{label}</span>
    </button>
  );
}

export function PhoneSettings() {
  const [awake] = useAwake();
  const [phone, set] = useState<{ host: string | null; paired: boolean; code?: string } | null>(null);
  const [error, setError] = useState("");
  const [remote, setRemote] = useState(false);
  const load = () => call("/api/phone").then((next) => set((was) => ({ ...next, code: next.paired ? undefined : was?.code })), () => {});
  useEffect(() => {
    setRemote(location.hostname.endsWith(".ts.net"));
    void load();
  }, []);
  useEffect(() => {
    if (!phone?.code) return;
    const timer = setInterval(load, 3000); // shows "Paired" once the phone has typed the code
    return () => clearInterval(timer);
  }, [phone?.code]);
  const act = (body: unknown) =>
    call("/api/phone", body).then(
      (next) => {
        setError("");
        set(next);
        void call("/api/awake").then((detail) => dispatchEvent(new CustomEvent(EVENT, { detail })), () => {});
      },
      (e: Error) => setError(e.message),
    );
  if (!phone || !awake) return <div className="sk" style={{ height: 120 }} aria-hidden="true" />;
  return (
    <>
      <Group>
        <Line name={tr("Keep this Mac awake")} sub={awake.phone ? tr("On because phone access is on") : undefined}>
          <Switch on={awake.manual || awake.phone} label={tr("Keep this Mac awake")} onChange={(on) => void (!awake.phone && setAwake(on).catch(() => {}))} />
        </Line>
      </Group>
      <p className="ph-note">{tr("Your phone cannot wake a sleeping Mac, and with the lid closed it sleeps anyway. Keep OpenHarness open.")}</p>
      {!remote && (
        <>
          <Group>
            <form className="ph-form" onSubmit={(e) => (e.preventDefault(), void act({ action: "host", host: new FormData(e.currentTarget).get("host") }))}>
              <input name="host" key={phone.host ?? ""} defaultValue={phone.host ?? ""} placeholder="mac.tail1234.ts.net" aria-label={tr("Name of this Mac in Tailscale")} autoCapitalize="off" spellCheck={false} />
              <button type="submit" className="btn q">{tr("Save")}</button>
            </form>
            {phone.host && (
              <Line name={phone.paired ? tr("Phone paired") : tr("No phone paired")} sub={phone.code ? <span className="num ph-code">{phone.code}</span> : undefined}>
                <button type="button" className="btn q" onClick={() => void act({ action: phone.paired ? "unpair" : "code" })}>
                  {phone.paired ? tr("Unpair phone") : tr("Pairing code")}
                </button>
              </Line>
            )}
          </Group>
          {error && <p className="ph-note" role="alert">{tr(error)}</p>}
          <ol className="ph-note">
            <li>{tr("Install Tailscale on this Mac and your iPhone and sign in with the same account.")}</li>
            <li>{tr("Run in Terminal:")} <code>tailscale serve --bg --https=8444 http://127.0.0.1:3000</code></li>
            <li>{tr("Fill in the .ts.net name of this Mac above and make a pairing code (valid 10 minutes).")}</li>
            <li>{phone.host ? <>{tr("Open on your iPhone:")} <code>https://{phone.host}:8444</code></> : tr("Then open the address on your iPhone.")}</li>
          </ol>
        </>
      )}
    </>
  );
}
