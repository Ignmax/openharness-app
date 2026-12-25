// Monthly per-provider token and USD cost totals counted by this app in data/provider-usage.json.
// No "@/" imports so node --test can load it directly.
import path from "node:path";
import { DATA_DIR, readJsonFile, withFileLock, writeFileSecureAtomic } from "./state-core.ts";
import type { AppUsage } from "./providers.ts";

const DEFAULT_USAGE_FILE = path.join(DATA_DIR, "provider-usage.json");
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);

type UsageDisk = Record<string, Record<string, AppUsage>>;

export interface UsageStore {
  get(providerId: string, now?: Date): AppUsage;
  record(providerId: string, inTokens: number, outTokens: number, costUsd: number | null, now?: Date): AppUsage;
}

export function monthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

// Catalogue prices are USD per 1,000,000 tokens; without both prices cost stays null.
export function computeCostUsd(
  inTokens: number,
  outTokens: number,
  price?: { in?: number; out?: number }
): number | null {
  if (!price || typeof price.in !== "number" || typeof price.out !== "number") return null;
  if (!Number.isFinite(price.in) || !Number.isFinite(price.out)) return null;
  const i = Math.max(0, Number.isFinite(inTokens) ? inTokens : 0);
  const o = Math.max(0, Number.isFinite(outTokens) ? outTokens : 0);
  return (i * price.in + o * price.out) / 1_000_000;
}

const cleanTokens = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

export function createUsageStore(filePath = DEFAULT_USAGE_FILE): UsageStore {
  function parse(raw: unknown): UsageDisk {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("not an object");
    const out: UsageDisk = Object.create(null);
    for (const [month, providers] of Object.entries(raw)) {
      if (FORBIDDEN.has(month) || !providers || typeof providers !== "object" || Array.isArray(providers)) continue;
      const m: Record<string, AppUsage> = Object.create(null);
      for (const [pid, v] of Object.entries(providers as Record<string, unknown>)) {
        if (FORBIDDEN.has(pid) || !v || typeof v !== "object" || Array.isArray(v)) continue;
        const r = v as Record<string, unknown>;
        m[pid] = {
          in: typeof r.in === "number" && Number.isFinite(r.in) ? r.in : 0,
          out: typeof r.out === "number" && Number.isFinite(r.out) ? r.out : 0,
          cost: typeof r.cost === "number" && Number.isFinite(r.cost) ? r.cost : null,
        };
      }
      out[month] = m;
    }
    return out;
  }
  const readAll = () => readJsonFile(filePath, parse) ?? (Object.create(null) as UsageDisk);

  return {
    get(providerId: string, now = new Date()): AppUsage {
      if (FORBIDDEN.has(providerId)) return { in: 0, out: 0, cost: null };
      const rec = readAll()[monthKey(now)]?.[providerId];
      return rec ? { in: rec.in, out: rec.out, cost: rec.cost } : { in: 0, out: 0, cost: null };
    },
    record(providerId: string, inTokens: number, outTokens: number, costUsd: number | null, now = new Date()): AppUsage {
      if (FORBIDDEN.has(providerId)) return { in: 0, out: 0, cost: null };
      // Read, add and write inside one lock: two answers that finish together both count.
      return withFileLock(filePath, () => {
        const data = readAll();
        const month = monthKey(now);
        const bucket = (data[month] ??= Object.create(null));
        const cur = bucket[providerId] ?? { in: 0, out: 0, cost: null };
        cur.in += cleanTokens(inTokens);
        cur.out += cleanTokens(outTokens);
        if (costUsd !== null && Number.isFinite(costUsd) && costUsd >= 0) {
          cur.cost = (cur.cost ?? 0) + costUsd;
        }
        bucket[providerId] = cur;
        writeFileSecureAtomic(filePath, JSON.stringify(data, null, 2), 0o600);
        return { in: cur.in, out: cur.out, cost: cur.cost };
      });
    },
  };
}

export const providerUsage = createUsageStore();
