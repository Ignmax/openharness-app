import React, { useEffect, useRef, useState } from "react";
import { headerOf, templateOf, type CatalogEntry } from "@/lib/connector-catalog";
import type { Bot, ConnectorId } from "@/lib/personal";
import { Back, BotChecks, Busy, change, ConLogo, Drawn, errorText, Examples, Fact, headerValue, post, useEscape } from "./ConnectorParts";
import { Out, setOwnConnectors } from "./ui";
import type { ChangeResponse } from "@/lib/connector-types";
import { tr } from "@/lib/i18n";

// Connecting in three steps: what it does, the key, which bots. Nothing stays behind until the app has answered.
export function Connect({ entry, bots, botsBusy, online, toggleBot, onBack, onDone }: { entry: CatalogEntry; bots: Bot[]; botsBusy: boolean; online: boolean; toggleBot: (id: ConnectorId, b: Bot) => void; onBack: () => void; onDone: (id: ConnectorId) => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [made, setMade] = useState<ConnectorId | null>(null);
  const run = useRef(0); // a newer number makes the answer of an older try worthless
  const draft = useRef<string | null>(null); // added on the server, not proven yet
  const head = useRef<HTMLHeadingElement>(null);
  const keyIn = useRef<HTMLInputElement>(null);
  const drop = () => {
    run.current++;
    const id = draft.current;
    draft.current = null;
    if (id) void change({ action: "delete", id });
  };
  useEffect(() => drop, []);
  useEffect(() => (keyIn.current ?? head.current)?.focus({ preventScroll: true }), [step]);

  const connect = async (key: string) => {
    if (busy) return;
    const mine = ++run.current;
    setErr("");
    setBusy(true);
    const headers = key ? { [headerOf(entry)]: headerValue(headerOf(entry), templateOf(entry), key) } : undefined;
    try {
      const saved = draft.current
        ? await post<ChangeResponse>({ action: "save", id: draft.current, headers: headers ?? {} })
        : await post<ChangeResponse>({ action: "add", kind: "http", name: entry.name, url: entry.url, headers });
      if (mine !== run.current) return void (await change({ action: "delete", id: saved.id })); // cancelled while it was being added
      draft.current = saved.id;
      const tested = await post<ChangeResponse>({ action: "test", id: saved.id });
      if (mine !== run.current) return;
      const test = tested.connectors.find((c) => c.id === saved.id)?.lastTest;
      if (!test?.ok) throw new Error(test?.error ? tr(test.error) : tr("The app could not be reached."));
      draft.current = null;
      setOwnConnectors(tested);
      setMade(saved.id as ConnectorId);
      setStep(3);
    } catch (e) {
      if (mine === run.current) {
        setErr(errorText(e));
        head.current?.focus({ preventScroll: true });
      }
    }
    if (mine === run.current) setBusy(false);
  };
  const cancel = () => {
    drop();
    setBusy(false);
    head.current?.focus({ preventScroll: true }); // the Cancel button goes away
  };
  const back = () => {
    if (busy) return cancel();
    if (made) return onDone(made);
    if (step === 2) return setErr(""), setStep(1);
    onBack();
  };
  useEscape(back);
  const free = entry.auth === "none";

  return (
    <div className="cn-root cn-page">
      {step < 3 && <Back label={step === 2 ? tr("Back") : tr("All connectors")} onClick={back} />}
      <div className="cn-head">
        <ConLogo entry={entry} name={entry.name} big />
        <div>
          <h3 ref={head} tabIndex={-1}>
            {step === 1 ? entry.name : step === 2 ? tr("Connect {name}", { name: entry.name }) : tr("{name} is connected", { name: entry.name })}
            {step === 3 && <Drawn />}
          </h3>
          <span className="cn-step num">{tr("Step {n} of 3", { n: step })}</span>
        </div>
      </div>

      {step === 1 && (
        <>
          <p className="cn-line">{tr(entry.line)}</p>
          <Examples list={entry.examples} />
          <dl className="cn-facts">
            <Fact name={tr("Reads")}>{tr(entry.reads)}</Fact>
            <Fact name={tr("Changes")}>{entry.changes ? tr(entry.changes) : tr("Nothing")}</Fact>
            {!free && <Fact name={tr("Needs")}>{tr(entry.needs)}</Fact>}
            <Fact name={tr("Costs")}>{tr(entry.cost)}</Fact>
          </dl>
          {entry.via && <p className="cn-via">{tr(entry.via)}</p>}
          <Problem err={err} online={online} />
          <div className="cn-acts">
            {busy ? (
              <Waiting onCancel={cancel} />
            ) : (
              <button type="button" className="btn" disabled={free && !online} onClick={() => (free ? void connect("") : setStep(2))}>
                {free ? tr("Connect") : tr("Continue")}
              </button>
            )}
          </div>
        </>
      )}

      {step === 2 && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const key = String(new FormData(e.currentTarget).get("key") ?? "").trim();
            if (!key && entry.auth === "key") {
              setErr(tr("Paste your key first."));
              return e.currentTarget.querySelector("input")?.focus();
            }
            void connect(key);
          }}
        >
          <label className="cn-key">
            {entry.auth === "optional" ? tr("Key (you can skip this)") : tr("Key")}
            <input ref={keyIn} name="key" type="password" autoComplete="off" spellCheck={false} disabled={busy} aria-invalid={!!err || undefined} aria-describedby="cn-key-note" />
          </label>
          <p className="cn-p" id="cn-key-note">
            {entry.keyHint && tr(entry.keyHint)} {tr("It stays on this Mac and is never shown again.")}
          </p>
          <dl className="cn-facts">
            <Fact name={tr("Needs")}>{tr(entry.needs)}</Fact>
            <Fact name={tr("Costs")}>{tr(entry.cost)}</Fact>
          </dl>
          <Problem err={err} online={online} />
          <div className="cn-acts">
            {busy ? (
              <Waiting onCancel={cancel} />
            ) : (
              <button className="btn" disabled={!online}>
                {tr("Connect")}
              </button>
            )}
            {!busy && <Out href={entry.getKey!}>{tr("Get a key")}</Out>}
          </div>
        </form>
      )}

      {step === 3 && made && (
        <>
          <section className="cn-sec">
            <h3>{tr("Which bots may use it?")}</h3>
            <BotChecks id={made} name={entry.name} bots={bots} disabled={botsBusy} onToggle={(b) => toggleBot(made, b)} />
          </section>
          <p className="cn-p">{tr("Your bots ask you before every action.")}</p>
          <div className="cn-acts">
            <button type="button" className="btn" onClick={() => onDone(made)}>
              {tr("Done")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const Waiting = ({ onCancel }: { onCancel: () => void }) => (
  <>
    <button type="button" className="btn q" onClick={onCancel} autoFocus>
      {tr("Cancel")}
    </button>
    <span role="status">
      <Busy text={tr("Connecting")} />
    </span>
  </>
);
const Problem = ({ err, online }: { err: string; online: boolean }) =>
  !online || err ? (
    <p className="cn-err" role="alert">
      {online ? err : tr("You are offline. Connecting works again when you are back.")}
    </p>
  ) : null;
