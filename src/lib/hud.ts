// From the last `done` event of a thread (the server reads it from claude's `result`).
import { tr } from "./i18n.ts";
export interface HudStats {
  model: string | null;
  effort: string | null;
  contextTokens: number | null;
  contextWindow: number | null;
  costUsd: number | null; // this message
  sessionCostUsd: number; // sum of this thread's messages since the app opened
  firstMs: number | null;
  warm: boolean;
}

export const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
export const pct = (f: number) => (f > 0 && f < 0.01 ? "<1%" : `${Math.round(f * 100)}%`);
export const resetIn = (at: number | null) => {
  if (!at) return "";
  const min = Math.max(0, Math.round((at * 1000 - Date.now()) / 60000));
  if (min >= 1440) return tr("resets in {d} d {h} h", { d: Math.floor(min / 1440), h: Math.floor((min % 1440) / 60) });
  return min >= 60 ? tr("resets in {h} h {min} min", { h: Math.floor(min / 60), min: min % 60 }) : tr("resets in {min} min", { min });
};
