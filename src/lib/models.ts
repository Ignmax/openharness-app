import type { Lang } from "./i18n.ts";
import { mark } from "./i18n.ts";
// The models of the picker, the chat route and the Auto rules: one list. No "@/" imports, so node --test can load it.
export const MODELS = [
  { id: "claude-opus-5-6", label: "Opus 5.6" },
  { id: "claude-sonnet-5-6", label: "Sonnet 5.6" },
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
] as const;
export type ModelId = (typeof MODELS)[number]["id"];
export type Effort = "low" | "medium" | "high" | "xhigh";
export const EFFORTS: { id: Effort; label: string }[] = [
  { id: "low", label: mark("Low") },
  { id: "medium", label: mark("Medium") },
  { id: "high", label: mark("High") },
  { id: "xhigh", label: "XHigh" },
];
export type FreeId = `free:${string}`;
export type ApiId = `api:${string}/${string}`;
export const API_PREFIX = "api:";

const API_PROVIDER = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const API_MODEL = /^[A-Za-z0-9~@_][A-Za-z0-9._:/@+~-]{0,179}$/;

export function parseApiModel(v: unknown): { providerId: string; modelId: string } | null {
  if (typeof v !== "string" || !v.startsWith(API_PREFIX)) return null;
  const rest = v.slice(API_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) return null;
  const providerId = rest.slice(0, slash);
  const modelId = rest.slice(slash + 1);
  if (!API_PROVIDER.test(providerId) || providerId.includes("..")) return null;
  if (!API_MODEL.test(modelId) || modelId.startsWith("/")) return null;
  return { providerId, modelId };
}
export const isApiModel = (v: unknown): v is ApiId => parseApiModel(v) !== null;

// What the owner set for one chat. "auto" leaves it to autoRoute.
export interface Pick {
  model: "auto" | ModelId | FreeId | ApiId;
  effort: "auto" | Effort;
  account?: string; // id of an account or key of that provider (with "auto": of Claude); left out = its default
}
export const MAIN_ACCOUNT = "main"; // what was there first: the login or key of this Mac
export const isAccountId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(v);
export const AUTO: Pick = { model: "auto", effort: "auto" };

// Effort of a model the owner picked himself, as long as he leaves the effort on Auto.
export const defaultEffort = (model: string): Effort => (model === "claude-opus-5-6" ? "high" : "medium");

export const MAX_FAVORITES = 5;
export const DEFAULT_FAVORITES: string[] = ["claude-sonnet-5-6", "claude-opus-5-6", "claude-opus-5-5"];

export const isModelId = (v: unknown): v is ModelId => MODELS.some((m) => m.id === v);
export const isEffort = (v: unknown): v is Effort => EFFORTS.some((e) => e.id === v);
export const isPickModel = (v: unknown): v is Pick["model"] =>
  v === "auto" || isModelId(v) || (typeof v === "string" && /^free:[\w./:@-]{1,120}$/.test(v)) || isApiModel(v);
export const parseFavorites = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v)].filter((x) => x !== "auto" && isPickModel(x)).slice(0, MAX_FAVORITES) : DEFAULT_FAVORITES);
export const effortLabel = (e: string) => EFFORTS.find((x) => x.id === e)?.label ?? "";

// "claude-opus-5-5[1m]" -> "Opus 5.5"
export function modelLabel(model: string): string {
  if (model.startsWith("free:")) return model.slice(5);
  const api = parseApiModel(model);
  if (api) return api.modelId;
  const m = /(haiku|sonnet|opus|fable)-(\d+)-(\d+)/i.exec(model);
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}.${m[3]}`;
  return model ? model[0].toUpperCase() + model.slice(1) : "unknown";
}

// Settings the engine reads; both may be missing in older saved state.
export interface EngineSettings {
  autoSwitch?: boolean; // default on: a cheaper model when the plan is almost used up
  keepAwake?: boolean; // default off: no sleep while a bot works
  stayAwake?: boolean; // the owner's own switch: no sleep while OpenHarness is open. Phone access switches it on too.
  memoryPaused?: boolean; // default off: bots read and save no memory
  language?: Lang; // of the interface; the bots follow "Answers" in the profile
  shopCountry?: string; // for shopping answers; empty = the region of this Mac
  shopCurrency?: string; // empty = the one of that country
}
