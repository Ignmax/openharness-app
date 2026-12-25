// Detects locally installed CLIs and running local OpenAI-compatible servers on this Mac.
// Never opens credentials, .env files, or Keychain, and never starts any of these programs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LOCAL_SERVERS } from "./provider-catalog.ts";
import type { Found, ProviderModel } from "./providers.ts";
import { mark, tr } from "./i18n.ts";

const LOCAL_PROBE_MS = 500;
const MAX_MODELS = 200;

export function parseModelsList(json: unknown): ProviderModel[] {
  const seen = new Set<string>();
  const out: ProviderModel[] = [];
  const push = (id: unknown, name?: unknown) => {
    if (typeof id !== "string" || !id.trim() || seen.has(id) || out.length >= MAX_MODELS) return;
    seen.add(id);
    const label = typeof name === "string" && name.trim() ? name.trim() : id;
    out.push({ id, name: label });
  };
  if (Array.isArray(json)) {
    for (const item of json) {
      if (typeof item === "string") push(item);
      else if (item && typeof item === "object") {
        const m = item as Record<string, unknown>;
        push(m.id ?? m.model ?? m.name, m.display_name ?? m.name);
      }
    }
    return out;
  }
  if (!json || typeof json !== "object") return out;
  const obj = json as Record<string, unknown>;
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (item && typeof item === "object") {
        const m = item as Record<string, unknown>;
        push(m.id, m.display_name ?? m.name);
      }
    }
  } else if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (item && typeof item === "object") {
        const m = item as Record<string, unknown>;
        push(m.model ?? m.name ?? m.id, m.name ?? m.model);
      }
    }
  }
  return out;
}

export async function probeLocalServer(
  id: "ollama" | "lmstudio",
  o: { fetchFn?: typeof fetch; timeoutMs?: number } = {}
): Promise<{ ok: boolean; models: ProviderModel[]; error?: string }> {
  const server = LOCAL_SERVERS[id];
  const fetchFn = o.fetchFn ?? fetch;
  const timeoutMs = o.timeoutMs ?? LOCAL_PROBE_MS;
  const tryUrl = async (url: string): Promise<{ ok: boolean; status: number; models: ProviderModel[] }> => {
    const res = await fetchFn(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) return { ok: false, status: res.status, models: [] };
    if (!res.ok) return { ok: false, status: res.status, models: [] };
    const json = await res.json().catch(() => null);
    return { ok: true, status: res.status, models: parseModelsList(json) };
  };
  try {
    const first = await tryUrl(`${server.api}/models`);
    if (first.ok) return { ok: true, models: first.models };
    if (id === "ollama" && first.status === 404) {
      const tags = await tryUrl(`${server.origin}/api/tags`);
      if (tags.ok) return { ok: true, models: tags.models };
    }
    return { ok: false, models: [], error: tr("{name} did not answer.", { name: server.name }) };
  } catch {
    return { ok: false, models: [], error: tr("{name} did not answer.", { name: server.name }) };
  }
}

export interface DetectFoundOptions {
  homeDir?: string;
  existsSync?: (p: string) => boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  getClaudeAuth?: () => Promise<{ loggedIn: boolean }>;
}

// "command": it can be run. "app": only the app is there.
function programExists(
  bins: string[],
  apps: string[],
  homeDir: string,
  exists: (p: string) => boolean
): "command" | "app" | null {
  const binDirs = [path.join(homeDir, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const dir of binDirs) {
    for (const bin of bins) {
      if (exists(path.join(dir, bin))) return "command";
    }
  }
  for (const app of apps) {
    if (exists(path.join("/Applications", app))) return "app";
  }
  return null;
}

const APP_ONLY = mark("Only the app is installed, not the command");
function cliButton(id: string, has: "command" | "app", state: "on" | "off" = "off"): NonNullable<Found["cli"]> {
  return has === "app" ? { id, state: "unsupported", reason: APP_ONLY } : { id, state };
}

export async function detectFound(o: DetectFoundOptions = {}): Promise<Found[]> {
  const homeDir = o.homeDir ?? os.homedir();
  const exists = o.existsSync ?? fs.existsSync;
  const timeoutMs = o.timeoutMs ?? LOCAL_PROBE_MS;

  const hasClaude = programExists(["claude"], ["Claude.app"], homeDir, exists);
  const hasCodex = programExists(["codex"], ["Codex.app"], homeDir, exists);
  const hasGemini = programExists(["gemini"], ["Gemini.app"], homeDir, exists);
  const hasOpencode = programExists(["opencode"], ["OpenCode.app"], homeDir, exists);
  const hasOllama = programExists(["ollama"], ["Ollama.app"], homeDir, exists);
  const hasLmstudio = programExists(["lms", "lmstudio"], ["LM Studio.app"], homeDir, exists);

  const [claudeAuth, ollamaProbe, lmstudioProbe] = await Promise.all([
    hasClaude && o.getClaudeAuth ? o.getClaudeAuth().catch(() => ({ loggedIn: false })) : Promise.resolve(null),
    probeLocalServer("ollama", { fetchFn: o.fetchFn, timeoutMs }),
    probeLocalServer("lmstudio", { fetchFn: o.fetchFn, timeoutMs }),
  ]);

  const found: Found[] = [];
  if (hasClaude) {
    found.push({ id: "claude", name: "Claude", kind: "cli", state: claudeAuth?.loggedIn ? "signed-in" : "installed", cli: cliButton("claude", hasClaude, "on"), api: { id: "anthropic", name: "Anthropic" } });
  }
  if (hasCodex) found.push({ id: "codex", name: "Codex", kind: "cli", state: "installed", cli: cliButton("codex-cli", hasCodex), api: { id: "openai", name: "OpenAI" } });
  if (hasGemini) found.push({ id: "gemini", name: "Gemini", kind: "cli", state: "installed", cli: { id: "gemini", state: "unsupported", reason: tr("Gemini CLI is not supported yet") }, api: { id: "google", name: "Google" } });
  if (hasOpencode) found.push({ id: "opencode", name: "OpenCode", kind: "cli", state: "installed", cli: cliButton("opencode-cli", hasOpencode), api: { id: "opencode", name: "OpenCode" } });
  if (ollamaProbe.ok) {
    found.push({ id: "ollama", name: "Ollama", kind: "server", state: "running", models: ollamaProbe.models });
  } else if (hasOllama) {
    found.push({ id: "ollama", name: "Ollama", kind: "server", state: "installed" });
  }
  if (lmstudioProbe.ok) {
    found.push({ id: "lmstudio", name: "LM Studio", kind: "server", state: "running", models: lmstudioProbe.models });
  } else if (hasLmstudio) {
    found.push({ id: "lmstudio", name: "LM Studio", kind: "server", state: "installed" });
  }
  return found;
}
