// Optional free models through a local FreeLLMAPI server (OpenAI-compatible). Off until the owner sets FREELLMAPI_KEY.
// Pure apart from fetch, and no "@/" imports, so node --test can load it directly.
import type { RuleOutcome } from "./router";
import type { ChatMessage } from "./types";
import { tr } from "./i18n.ts";

export const MAX_FREE_MODELS = 2; // Haiku, Sonnet and Opus are the other three of the five favourites
export const FREE_PREFIX = "free:";
const TIMEOUT_MS = 2 * 60 * 1000;
const MODEL_ID = /^[A-Za-z0-9][\w.:/@-]{0,99}$/;
// These names let FreeLLMAPI pick any model from its catalog; the owner wants to pick himself.
const ROUTED_NAME = /^(auto|fusion|claude)\b/i;

export interface FreeConfig {
  url: string;
  key: string;
}

// Only a server on this Mac: a remote address would get the key and every prompt.
export function freeConfig(env: Record<string, string | undefined>): FreeConfig | null {
  const key = env.FREELLMAPI_KEY?.trim();
  if (!key) return null;
  try {
    const url = new URL(env.FREELLMAPI_URL?.trim() || "http://127.0.0.1:3001/v1");
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return null;
    return { url: url.origin + url.pathname.replace(/\/+$/, ""), key };
  } catch {
    return null;
  }
}

export function parseFreeModels(v: unknown): string[] {
  if (!Array.isArray(v) || v.some((m) => typeof m !== "string")) throw new Error(tr("Free models must be a list of model names."));
  const ids = [...new Set((v as string[]).map((m) => m.trim()).filter(Boolean))];
  if (ids.length > MAX_FREE_MODELS) throw new Error(tr("Pick at most {n} free models.", { n: MAX_FREE_MODELS }));
  const bad = ids.find((m) => !MODEL_ID.test(m) || ROUTED_NAME.test(m));
  if (bad) throw new Error(tr('"{name}" is not a single model name.', { name: bad.slice(0, 100) }));
  return ids;
}

// shortcut: a word list cannot recognise every private message; the real gate is that the owner picks a free model himself.
const PRIVATE =
  /\b(wachtwoord\w*|password\w*|api key\w*|klant\w*|client\w*|leads?|factu\w*|invoice\w*|offerte\w*|dagboek|diary|adres|address|telefoonnummer|bsn|iban|e?mails?|appointments?|meetings?|schedule|notes?)\b/;
const CONTACT = /\S+@\S+\.\S+|(?:\d[ .-]?){9,}/;

// Judge every message on its own. The saved thread route stays "licht" when a later message is about the calendar,
// and the router's fallback is "licht" too, so neither is proof that a message may leave this Mac.
export function mayLeaveMac(text: string, outcome: RuleOutcome): boolean {
  if (!("route" in outcome) || outcome.route.profile !== "licht") return false;
  return !CONTACT.test(text) && !PRIVATE.test(text.toLowerCase().replace(/[^a-z0-9]+/g, " "));
}

export interface FreeMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const DEFAULT_EXTERNAL_SYSTEM = "Answer briefly, in the language of the question. Say so when you are not sure.";

// Only turns an external model already answered go along; what the owner told Claude stays here. No name, age or memory in the prompt.
// shortcut: Claude does not see these turns either; feed them to the Claude session if switching mid-chat gets confusing.
export function buildFreeMessages(history: ChatMessage[], content: string, system = DEFAULT_EXTERNAL_SYSTEM): FreeMessage[] {
  const turns: FreeMessage[] = [];
  history.forEach((m, i) => {
    const q = history[i - 1];
    if (m.role !== "assistant" || !m.route?.free || q?.role !== "user") return;
    turns.push({ role: "user", content: q.content }, { role: "assistant", content: m.content });
  });
  return [
    { role: "system", content: system || DEFAULT_EXTERNAL_SYSTEM },
    ...turns.slice(-20),
    { role: "user", content },
  ];
}

export async function runFree(o: {
  config: FreeConfig;
  model: string;
  messages: FreeMessage[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<{ text: string; servedBy: string; stopped: boolean }> {
  let text = "";
  let servedBy = o.model;
  try {
    const res = await fetch(`${o.config.url}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.config.key}` },
      body: JSON.stringify({ model: o.model, messages: o.messages, stream: true }),
      signal: AbortSignal.any([o.signal, AbortSignal.timeout(TIMEOUT_MS)]),
      redirect: "error",
    });
    if (!res.ok || !res.body) {
      const detail = await res.json().then((d) => d?.error?.message, () => null);
      throw new Error(typeof detail === "string" ? detail : tr("FreeLLMAPI answered with status {status}.", { status: res.status }));
    }
    servedBy = res.headers.get("x-routed-via") || o.model;
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    const reader = res.body.getReader();
    while (!finished) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          finished = true;
          break;
        }
        const chunk = JSON.parse(data);
        if (chunk.error) throw new Error(chunk.error.message || tr("The free model stopped with an error."));
        const delta = chunk.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta) {
          text += delta;
          o.onDelta(delta);
        }
      }
      if (done && !finished) throw new Error(tr("The free model stopped halfway."));
    }
    if (!text.trim()) throw new Error(tr("The free model gave an empty answer."));
    return { text, servedBy, stopped: false };
  } catch (err) {
    if (o.signal.aborted) return { text, servedBy, stopped: true };
    if (err instanceof Error && err.name === "TimeoutError") throw new Error(tr("The free model took longer than 2 minutes."));
    if (err instanceof TypeError) throw new Error(tr("FreeLLMAPI is not reachable on this Mac. Is it running?"));
    throw err;
  }
}
