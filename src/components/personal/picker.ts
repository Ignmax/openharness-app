// The logic of the model picker, the context pill and the keys of the chat bar. Relative imports only, so node --test can load it.
import type { HudStats } from "../../lib/hud.ts";
import { mark, tr } from "../../lib/i18n.ts";
import { MAX_FAVORITES, MODELS, parseApiModel, type Pick } from "../../lib/models.ts";
import type { Account } from "../../lib/providers.ts";

export interface ModelGroup {
  id: string; // "claude", "free" or "api:<provider>"
  name: string;
  logo: string; // provider id
  models: { id: string; name: string }[];
}

// Company first, then its models. A chat that has to stay on Claude gets Claude only.
export function modelGroups(connected: { id: string; name: string; models: { id: string; name: string }[] }[] | null, freeModels: string[], claudeOnly = false): ModelGroup[] {
  const claude: ModelGroup = { id: "claude", name: "Claude", logo: "claude", models: MODELS.map((m) => ({ id: m.id, name: m.label })) };
  if (claudeOnly) return [claude];
  const api = (connected ?? []).filter((c) => c.models.length).map((c) => ({ id: `api:${c.id}`, name: c.name, logo: c.id, models: c.models.map((m) => ({ id: `api:${c.id}/${m.id}`, name: m.name })) }));
  const free = freeModels.length ? [{ id: "free", name: tr("Free models"), logo: "free", models: freeModels.map((m) => ({ id: `free:${m}`, name: m })) }] : [];
  return [claude, ...api, ...free];
}

// Always on the raw list: a favourite that cannot be shown right now must not be erased.
export const toggleFavorite = (favorites: string[], id: string) =>
  favorites.includes(id) ? favorites.filter((f) => f !== id) : favorites.length < MAX_FAVORITES ? [...favorites, id] : favorites;

// The server treats a model it may not or cannot use as Auto, so the chip says the same.
export function usable(model: string, connected: { id: string }[] | null, freeModels: string[], claudeOnly = false): boolean {
  const api = parseApiModel(model);
  if (api) return !claudeOnly && (connected === null || connected.some((c) => c.id === api.providerId));
  return !model.startsWith("free:") || (!claudeOnly && freeModels.includes(model.slice(5)));
}

export const LIMITS: [string, string][] = [["auto", mark("Auto")], ["1000000", "1M"], ["500000", "500K"], ["400000", "400K"], ["300000", "300K"]];
// A digit picks an option of a question: with a modifier always, bare only while your own answer is still empty.
export function optionKey(e: { key: string; code: string; metaKey: boolean; altKey: boolean; ctrlKey: boolean }, box: { own: boolean; value: string } | null): number {
  const byCode = /^Digit[1-9]$/.test(e.code) ? Number(e.code[5]) : 0; // ⌥1 types another character, the key stays the same
  if (e.metaKey || e.altKey) return byCode;
  if (e.ctrlKey) return box ? byCode : 0;
  if (!box) return byCode;
  return box.own && !box.value && /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
}

// With a message waiting, Stop takes only the newest of those back; the answer that is being made goes on.
export function stopTargets<T extends { waiting: boolean }>(jobs: T[]): T[] {
  const waiting = jobs.filter((j) => j.waiting);
  return waiting.length ? waiting.slice(-1) : jobs;
}

// Blue, orange, red.
export const tone = (n: number) => (n < 60 ? "var(--info)" : n < 85 ? "var(--warning)" : "var(--danger)");

export function contextOf(stats: HudStats | null | undefined, limit: string) {
  const size = limit === "auto" ? stats?.contextWindow : Math.min(Number(limit), stats?.contextWindow || Infinity);
  const used = stats?.contextTokens != null && size ? Math.min(100, Math.round((stats.contextTokens / size) * 100)) : null;
  return { size, used };
}

// Why Auto took a model (auto-route.ts). Saved with the answer, so in English; one of them holds a number.
export const planUsed = (reason: string) => /^plan (\d+)% used$/.exec(reason)?.[1];
export const reasonText = (reason: string) => {
  const n = planUsed(reason);
  return n ? tr("plan {n}% used", { n }) : tr(reason);
};

// The first layer of the picker: Auto, three Claude models, your favourites and what is on now. The rest is behind "All models".
export const firstModels = (favorites: string[], now: string): string[] => [...new Set(["auto", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", ...favorites, now])];

// === keys and logins ===
export const pickProvider = (model: string): string => parseApiModel(model)?.providerId ?? (model.startsWith("free:") ? "free" : "claude");
// The key or login stays with its provider: another model of the same one keeps it, another provider drops it.
export function choosePick(pick: Pick, model: string): Pick {
  const next: Pick = { model: model as Pick["model"], effort: model === "auto" ? "auto" : pick.effort };
  return pick.account && pickProvider(model) === pickProvider(pick.model) ? { ...next, account: pick.account } : next;
}
export const canUse = (a: Account) => !a.signIn && a.ok !== false;

type Accounts = { accounts: Account[]; defaultAccount: string };
// What the picker offers and the chip names. `now` null: the chosen one is gone, and nothing takes its place by itself.
export function accountsOf(pick: Pick, conn: Accounts): { list: Account[]; now: Account | null; several: boolean } {
  const id = pick.account ?? conn.defaultAccount;
  const list = conn.accounts.filter((a) => canUse(a) || a.id === id);
  return { list, now: conn.accounts.find((a) => a.id === id) ?? null, several: list.length > 1 };
}
// After a failed answer: the others of that provider, as long as this chat still uses it.
export const switchTo = (pick: Pick, fail: { provider: string; account: string }, conn: Accounts | null | undefined): Account[] =>
  conn && pickProvider(pick.model) === fail.provider ? conn.accounts.filter((a) => canUse(a) && a.id !== fail.account) : [];
// Who may take over as default when this one is removed: working ones first, never a login that is not signed in yet.
export function heirs(conn: Accounts, id: string): Account[] {
  const others = conn.accounts.filter((a) => a.id !== id && !a.signIn);
  if (id !== conn.defaultAccount) return [];
  return others.some(canUse) ? others.filter(canUse) : others;
}

const POPULAR = ["anthropic", "openai", "google", "openrouter", "deepseek", "mistral", "groq", "togetherai", "perplexity", "xai"];
export const popular = <T extends { id: string; usable: boolean }>(all: T[], connected: { id: string }[]): T[] =>
  POPULAR.flatMap((id) => all.find((x) => x.id === id && x.usable && !connected.some((c) => c.id === id)) ?? []).slice(0, 6);
