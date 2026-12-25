"use client";

import React from "react";
import type { Limits } from "@/lib/claude-stream";
import { fmtTokens } from "@/lib/hud";
import { MAIN_ACCOUNT } from "@/lib/models";
import type { Conn } from "@/lib/providers";
import { tr } from "@/lib/i18n";
import { tone } from "./picker";
import { Logo, Meter, PlanLimits, ProviderLogo, named } from "./ui";
import { useProviders } from "./useProviders";

export interface UsageRingProps {
  week: number | null;
  five: number | null;
  size: number;
  provider: string | null; // the provider of the open chat
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const round = (v: number) => Math.round(v * 100) / 100;
const ringTone = (left: number) => tone(100 - clamp(left) * 100);

// The two rings are the limits of the Claude plan, so they stay empty next to the logo of another provider.
// Outer = weekly, inner = 5-hour; separated by radius and stroke weight in addition to their labels.
export function UsageRing({ size, provider, ...left }: UsageRingProps) {
  const { week, five } = provider && provider !== "claude" ? { week: null, five: null } : left;
  const k = size / 36;
  const c = size / 2;
  const outer = round(16 * k);
  const inner = round(11.5 * k);
  const outerSw = round(2.8 * k);
  const innerSw = round(2.2 * k);
  return (
    <span className="ur" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <g transform={`rotate(-90 ${c} ${c})`}>
          <circle cx={c} cy={c} r={outer} stroke="var(--track)" style={{ strokeWidth: outerSw }} />
          {week !== null && <circle cx={c} cy={c} r={outer} stroke={ringTone(week)} style={{ strokeWidth: outerSw }} pathLength={100} strokeDasharray={`${clamp(week) * 100} 100`} strokeLinecap="butt" />}
          <circle cx={c} cy={c} r={inner} stroke="var(--track)" style={{ strokeWidth: innerSw }} />
          {five !== null && <circle cx={c} cy={c} r={inner} stroke={ringTone(five)} style={{ strokeWidth: innerSw }} pathLength={100} strokeDasharray={`${clamp(five) * 100} 100`} strokeLinecap="butt" />}
        </g>
      </svg>
      {provider && <ProviderLogo id={provider} />}
    </span>
  );
}

// What a provider says about your balance or limit.
export function AccountUsage({ usage }: { usage: Conn["usage"] }) {
  if (usage.kind === "none" || !usage.text) return <small>{tr("Limit not available")}</small>;
  if (usage.limit && usage.limit > 0 && usage.used !== undefined) {
    const part = clamp(usage.used / usage.limit);
    return <Meter label={tr("Limit")} value={usage.text} part={part} color={tone(part * 100)} />;
  }
  return (
    <div className="l">
      <span>{tr("Balance")}</span>
      <b>{usage.text}</b>
    </div>
  );
}
// With several keys or logins every number says whose it is.
export function AccountUsages({ conn }: { conn: Conn }) {
  const one = (a: Pick<Conn, "ok" | "error" | "usage">) => (a.ok === false ? <p className="err">{a.error ?? (conn.kind === "cli" ? tr("This login does not work any more.") : tr("This key does not work any more."))}</p> : <AccountUsage usage={a.usage} />);
  const told = conn.accounts.filter((a) => a.ok === false || a.usage.kind !== "none");
  if (conn.accounts.length < 2 || !told.length) return one(conn);
  return told.map((a) => (
    <div key={a.id} className="ua">
      <b className="t">{named(a.name)}</b>
      {one(a)}
    </div>
  ));
}
// The Claude plan. With more logins every row says whose it is, the default one first.
export function PlanUsage({ limits }: { limits: Record<string, Limits> }) {
  const { claude } = useProviders();
  const logins = claude?.accounts ?? [];
  if (logins.length < 2) return <PlanLimits limits={limits[logins[0]?.id ?? MAIN_ACCOUNT] ?? null} />;
  return [...logins].sort((a, b) => Number(b.id === claude!.defaultAccount) - Number(a.id === claude!.defaultAccount)).map((a) => (
    <div key={a.id} className="ua">
      <b className="t">{named(a.name)}</b>
      <PlanLimits limits={limits[a.id] ?? null} />
    </div>
  ));
}
export const planLeft = (l: Limits | null | undefined) => {
  const left = (w: Limits["fiveHour"] | undefined) => (w ? Math.max(0, 1 - w.utilization) : null);
  return { five: left(l?.fiveHour), week: left(l?.sevenDay) };
};
const dollars = (n: number) => (n > 0 && n < 0.01 ? "< $0.01" : `$${n.toFixed(2)}`);
export const appUsage = ({ in: i, out, cost }: Conn["app"]) => (i + out === 0 ? tr("Nothing yet") : `${tr("{n} tokens", { n: fmtTokens(i + out) })} · ${cost === null ? tr("Price unknown") : dollars(cost)}`);

// In the popover of the ring: the Claude plan first, then what each API key costs.
export function UsageList({ limits }: { limits: Record<string, Limits> }) {
  const { connected } = useProviders();
  return (
    <>
      <div className="ub">
        <Logo id="claude" />
        <div>
          <PlanUsage limits={limits} />
        </div>
      </div>
      {connected?.map((c) => (
        <div key={c.id} className="ub">
          <ProviderLogo id={c.id} />
          <div>
            {c.kind === "local" ? <small>{tr("Runs on this Mac")}</small> : <AccountUsages conn={c} />}
            <div className="l">
              <span>{tr("This month")}</span>
              <b>{appUsage(c.app)}</b>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
