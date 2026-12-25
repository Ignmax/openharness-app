// What the setup bot shows about the providers: plain facts from /api/providers, no model call. Pure and browser safe.
import { CLI_IDS, type Conn, type Found } from "./providers.ts";

// What this app can find on a Mac by itself. `conn`: the id it has once it is connected.
export const LOCAL_AI = [
  { id: "claude", conn: CLI_IDS.claude, name: "Claude", get: "https://claude.com/claude-code" },
  { id: "codex", conn: CLI_IDS.codex, name: "Codex", get: "https://developers.openai.com/codex" },
  { id: "gemini", conn: "google", name: "Gemini", get: "" }, // only with a key, so there is nothing to install
  { id: "opencode", conn: CLI_IDS.opencode, name: "OpenCode", get: "https://opencode.ai" },
  { id: "ollama", conn: "ollama", name: "Ollama", get: "https://ollama.com" },
  { id: "lmstudio", conn: "lmstudio", name: "LM Studio", get: "https://lmstudio.ai" },
] as const;

export interface AiChecks {
  linked: Conn[];
  found: Found[]; // on this Mac, not connected
  missing: (typeof LOCAL_AI)[number][];
  ready: boolean; // at least one can answer
}

export function aiChecks({ connected, claude, found }: { connected: Conn[] | null; claude: Conn | null; found: Found[] }): AiChecks {
  const here = (id: string) => found.some((f) => f.id === id);
  // Claude always has an entry, also on a Mac without it.
  const linked = [...(claude && (here("claude") || claude.ok) ? [claude] : []), ...(connected ?? []).filter((c) => c.id !== "claude")];
  const has = (id: string) => linked.some((c) => c.id === id);
  const connOf = (id: string) => LOCAL_AI.find((x) => x.id === id)?.conn ?? id;
  return {
    linked,
    found: found.filter((f) => !has(connOf(f.id))),
    missing: LOCAL_AI.filter((x) => !here(x.id) && !has(x.conn)),
    ready: linked.some((c) => c.ok !== false),
  };
}
