// What the Memory screen shows: per group (all bots first, then each bot) the facts that match.
import { tr } from "./i18n.ts";
export type Stored = { core: string[]; bots: Record<string, string[]>; late: Record<string, string[]> };
export type MemoryGroup = { id: string; name: string; facts: string[] };

// only: "" everything, or the id of one bot: its own facts and the shared ones, because both count there.
export function memoryGroups(stored: Stored, bots: { id: string; name: string }[], { find = "", only = [], gone = [] }: { find?: string; only?: string[]; gone?: string[] }): MemoryGroup[] {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (facts: string[] = []) => [...new Set(facts)].filter((f) => !gone.includes(f) && words.every((w) => f.toLowerCase().includes(w)));
  const left = only.length ? [] : Object.keys(stored.bots).filter((id) => !bots.some((b) => b.id === id)); // the files stay when a bot goes
  return [{ id: "", name: tr("All bots"), facts: hits(stored.core) }, ...bots.filter((b) => !only.length || only.includes(b.id)).map((b) => ({ id: b.id, name: b.name, facts: hits(stored.bots[b.id]).filter((f) => !stored.core.includes(f)) })), { id: "?", name: tr("Deleted bots"), facts: hits(left.flatMap((id) => stored.bots[id])) }].filter((g) => g.facts.length);
}
export const memoryCount = (s: Stored) => new Set([...s.core, ...Object.values(s.bots).flat()]).size;
