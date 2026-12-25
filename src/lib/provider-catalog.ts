// Read-only loader and search over src/lib/provider-catalog.json (models.dev, MIT) plus fixed local server addresses.
// Requests may only ever use validated https addresses from this catalogue or the two fixed loopback servers below.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isLoopbackHostname, validateExternalUrl } from "./security.ts";
import type { CatalogModel, ProviderDetail, ProviderSearchResult } from "./providers.ts";

export interface CatalogEntry {
  id: string;
  name: string;
  kind: "openai" | "anthropic";
  api: string | null;
  doc: string;
  env?: string[];
  models: CatalogModel[];
}

export interface LocalServer {
  id: "ollama" | "lmstudio";
  name: string;
  kind: "openai";
  api: string;
  origin: string;
  doc: string;
}

export const LOCAL_SERVERS: Record<"ollama" | "lmstudio", LocalServer> = {
  ollama: {
    id: "ollama",
    name: "Ollama",
    kind: "openai",
    api: "http://127.0.0.1:11434/v1",
    origin: "http://127.0.0.1:11434",
    doc: "https://ollama.com",
  },
  lmstudio: {
    id: "lmstudio",
    name: "LM Studio",
    kind: "openai",
    api: "http://127.0.0.1:1234/v1",
    origin: "http://127.0.0.1:1234",
    doc: "https://lmstudio.ai",
  },
};

const FEATURED_ORDER = [
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "deepseek",
  "xai",
  "mistral",
  "groq",
  "togetherai",
  "fireworks-ai",
  "cerebras",
  "perplexity",
  "huggingface",
  "moonshotai",
  "alibaba",
  "zai",
  "minimax",
  "sambanova",
  "nvidia",
  "nebius",
  "baseten",
  "opencode",
  "ollama-cloud",
  "lmstudio",
];
const FEATURED_RANK = new Map(FEATURED_ORDER.map((id, i) => [id, i]));
const ALIASES: Record<string, string> = {
  google: "gemini",
  anthropic: "claude",
  xai: "grok xai",
  openai: "chatgpt gpt",
};

const NON_CHAT = /(^|[-_/:])(embed|embedding|whisper|ocr|tts|rerank|reranker|guard|audio|lyria|image|video|detector|translate|asr|stt)([-_/:]|$)/i;

// Keep the catalogue's exact path (do not add /v1), only trim trailing slashes and enforce public https://.
export function usableProviderApi(api: string | null | undefined): string | null {
  if (typeof api !== "string" || !api.trim()) return null;
  try {
    const clean = validateExternalUrl(api, { allowLoopbackHttp: false, fieldName: "Provider API" });
    const parsed = new URL(clean);
    if (parsed.protocol !== "https:" || isLoopbackHostname(parsed.hostname)) return null;
    return clean.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export const isUsableCatalogProvider = (entry: Pick<CatalogEntry, "api" | "kind">): boolean =>
  (entry.kind === "openai" || entry.kind === "anthropic") && usableProviderApi(entry.api) !== null;

let cache: { list: CatalogEntry[]; byId: Map<string, CatalogEntry> } | null = null;

function loadCatalog(): { list: CatalogEntry[]; byId: Map<string, CatalogEntry> } {
  if (cache) return cache;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "provider-catalog.json"),
    path.join(process.cwd(), "src", "lib", "provider-catalog.json"),
  ];
  let list: CatalogEntry[] = [];
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        list = parsed as CatalogEntry[];
        break;
      }
    } catch {
      // try next candidate
    }
  }
  const byId = new Map<string, CatalogEntry>();
  for (const entry of list) {
    if (entry && typeof entry.id === "string") byId.set(entry.id, entry);
  }
  cache = { list, byId };
  return cache;
}

export const getCatalog = (): CatalogEntry[] => loadCatalog().list;

export const getCatalogProvider = (id: string): CatalogEntry | null => loadCatalog().byId.get(id) ?? null;

export function getLocalServer(id: string): LocalServer | null {
  if (id === "ollama") return LOCAL_SERVERS.ollama;
  if (id === "lmstudio") return LOCAL_SERVERS.lmstudio;
  return null;
}

function catalogCompare(a: CatalogEntry, b: CatalogEntry): number {
  const ua = isUsableCatalogProvider(a) ? 0 : 1;
  const ub = isUsableCatalogProvider(b) ? 0 : 1;
  if (ua !== ub) return ua - ub;
  const ra = FEATURED_RANK.get(a.id) ?? Infinity;
  const rb = FEATURED_RANK.get(b.id) ?? Infinity;
  if (ra !== rb) return ra - rb;
  return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
}

export function searchCatalog(query: string): ProviderSearchResult[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = getCatalog();
  const matched = words.length
    ? all.filter((p) => {
        const hay = `${p.id} ${p.name} ${ALIASES[p.id] ?? ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
    : [...all];

  const full = words.join(" ");
  matched.sort((a, b) => {
    if (full) {
      const score = (p: CatalogEntry) => {
        const id = p.id.toLowerCase();
        const name = p.name.toLowerCase();
        if (id === full || name === full) return 0;
        if (id.startsWith(full) || name.startsWith(full)) return 1;
        return 2;
      };
      const sa = score(a);
      const sb = score(b);
      if (sa !== sb) return sa - sb;
    }
    return catalogCompare(a, b);
  });

  return matched.map((p) => ({
    id: p.id,
    name: p.name,
    doc: p.doc || "",
    usable: isUsableCatalogProvider(p),
  }));
}

export function getProviderDetail(id: string): ProviderDetail | null {
  const p = getCatalogProvider(id);
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    doc: p.doc || "",
    usable: isUsableCatalogProvider(p),
    models: p.models.map((m) => ({
      id: m.id,
      name: m.name,
      ...(typeof m.ctx === "number" ? { ctx: m.ctx } : {}),
      ...(typeof m.in === "number" ? { in: m.in } : {}),
      ...(typeof m.out === "number" ? { out: m.out } : {}),
    })),
  };
}

export function findCatalogModel(providerId: string, modelId: string): CatalogModel | null {
  const p = getCatalogProvider(providerId);
  if (!p) return null;
  return p.models.find((m) => m.id === modelId) ?? null;
}

// Pick the cheapest chat-capable model for a 1-token key verification fallback when /models is absent.
export function cheapestModel(models: CatalogModel[]): CatalogModel | null {
  if (!models.length) return null;
  const chat = models.filter((m) => !NON_CHAT.test(m.id));
  const pool = chat.length ? chat : models;
  const withOutput = pool.filter((m) => m.out === undefined || m.out > 0 || (m.in === 0 && m.out === 0));
  const candidates = withOutput.length ? withOutput : pool;
  const priced = candidates.filter((m) => typeof m.in === "number" && Number.isFinite(m.in) && typeof m.out === "number" && Number.isFinite(m.out));
  if (!priced.length) return candidates[0];
  return priced.reduce((best, cur) => (cur.in! + cur.out! < best.in! + best.out! ? cur : best));
}
