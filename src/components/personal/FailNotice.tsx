"use client";

import React, { useEffect, useState } from "react";
import type { Pick } from "@/lib/models";
import type { ProviderFailure } from "@/lib/providers";
import type { ChatMessage } from "@/lib/types";
import { tr } from "@/lib/i18n";
import { switchTo } from "./picker";
import { Icon, Item, Menu, named } from "./ui";
import { connOf, loadProviders, useProviders } from "./useProviders";

export interface FailActions {
  pick: Pick; // what this chat uses now
  onPick: (p: Pick) => Promise<string | null>;
  onAgain: (answerId: string) => Promise<string | null>;
  onProviders: () => void;
}
const PASSES: ProviderFailure["code"][] = ["limit", "rate", "unreachable", "search", "none"]; // over by itself, or nothing is broken: a warning, not an error

// An answer that failed: why, which account it was, and the ways on. Nothing switches without a click.
export function FailNotice({ m, fail, fresh, last, pick, onPick, onAgain, onProviders }: { m: ChatMessage; fail: ProviderFailure; fresh: boolean; last: boolean } & FailActions) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const conn = connOf(useProviders(last), fail.provider);
  const none = fail.code === "none"; // no AI at all: there is no other model or account to offer
  const others = none || fail.code === "search" ? [] : switchTo(pick, fail, conn); // no other account of it can search either
  // What was known about the accounts may be from before this failure.
  useEffect(() => {
    if (fresh) void loadProviders();
  }, []);
  const again = async (to?: string) => {
    setErr("");
    setBusy(true);
    const problem = (to && (await onPick({ ...pick, account: to }))) || (await onAgain(m.id));
    setBusy(false);
    if (problem) setErr(problem);
  };
  return (
    <div className={`fail${PASSES.includes(fail.code) ? " soft" : ""}`} role={fresh && last ? "alert" : undefined}>
      <Icon n="warn" size={18} />
      <div>
        <p>{m.content}</p>
        {!none && fail.code !== "error" && <small>{[fail.providerName, fail.accountName].filter(Boolean).join(" · ")}</small>}
        {last && (
          <div className="ask-f">
            {none && (
              <button type="button" className="b p" onClick={onProviders}>
                {tr("Connect an AI")}
              </button>
            )}
            {others.length > 3 ? (
              <Menu
                className="b"
                label={tr("Use another account")}
                face={
                  <>
                    {tr("Use another account")}
                    <Icon n="down" size={12} />
                  </>
                }
              >
                {(close) =>
                  others.map((a) => (
                    <Item key={a.id} disabled={busy} onClick={() => (close(), void again(a.id))}>
                      {named(a.name)}
                    </Item>
                  ))
                }
              </Menu>
            ) : (
              others.map((a) => (
                <button key={a.id} type="button" className="b" title={named(a.name)} disabled={busy} onClick={() => void again(a.id)}>
                  <span className="t">{tr("Use {name}", { name: named(a.name) })}</span>
                </button>
              ))
            )}
            {!none && !others.length && (
              <button type="button" className="b" disabled={busy} onClick={() => document.querySelector<HTMLElement>(".oh2 .f .mp-c")?.click()}>
                {tr("Choose another model")}
              </button>
            )}
            <button type="button" className="b" disabled={busy} onClick={() => void again()}>
              {tr("Try again")}
            </button>
            {!none && (
              <button type="button" className="b" onClick={onProviders}>
                {tr("Open providers")}
              </button>
            )}
          </div>
        )}
        {err && <p className="err" role="alert">{err}</p>}
      </div>
    </div>
  );
}
