// HTTP client for connected model providers (OpenAI-compatible and Anthropic Messages API).
// Always uses redirect: "error", explicit timeouts, catalogue-only URLs, and key scrubbing.
import { DEFAULT_EXTERNAL_SYSTEM, type FreeMessage } from "./free-llm.ts";
import { TONES, type Bot } from "./personal.ts";
import { cheapestModel } from "./provider-catalog.ts";
import { parseModelsList } from "./provider-found.ts";
import { scrubKey } from "./provider-keys.ts";
import type { CatalogModel, ProviderModel, ProviderUsage } from "./providers.ts";
import { tr } from "./i18n.ts";

const ANTHROPIC_VERSION = "2023-06-01";
const TEST_TIMEOUT_MS = 15_000;
const CHAT_TIMEOUT_MS = 2 * 60 * 1000;

export interface ResolvedProvider {
  id: string;
  name: string;
  kind: "openai" | "anthropic";
  api: string; // validated https:// catalogue base URL (no trailing slash) or fixed local loopback URL
  local?: boolean;
  models: CatalogModel[];
}

export class ProviderError extends Error {
  code: "auth" | "credit" | "rate" | "redirect" | "unreachable";
  constructor(message: string, code: "auth" | "credit" | "rate" | "redirect" | "unreachable") {
    super(message);
    this.code = code;
  }
}

export function buildHeaders(kind: "openai" | "anthropic", key: string, json = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  if (kind === "anthropic") {
    if (key) headers["x-api-key"] = key;
    headers["anthropic-version"] = ANTHROPIC_VERSION;
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function isRedirectError(err: unknown): boolean {
  const parts: string[] = [];
  if (err instanceof Error) {
    parts.push(err.message);
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause instanceof Error) parts.push(cause.message);
    else if (typeof cause === "string") parts.push(cause);
  }
  return /redirect/i.test(parts.join(" "));
}

async function safeFetch(
  url: string,
  init: RequestInit,
  o: { providerName: string; timeoutMs: number; signal?: AbortSignal; fetchFn?: typeof fetch }
): Promise<Response> {
  const fetchFn = o.fetchFn ?? fetch;
  const timeout = AbortSignal.timeout(o.timeoutMs);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, redirect: "error", signal });
  } catch (err) {
    if (o.signal?.aborted) throw err;
    if (isRedirectError(err)) throw new ProviderError(tr("Redirects are not allowed."), "redirect");
    throw new ProviderError(tr("{name} did not answer.", { name: o.providerName }), "unreachable");
  }
  if (res.status >= 300 && res.status < 400) {
    throw new ProviderError(tr("Redirects are not allowed."), "redirect");
  }
  return res;
}

const CREDIT_RE = /insufficient[_ ]?(quota|balance|credits?|funds?)|credit balance is too low|out of credits?|no credits?|exceeded your current quota|billing/i;
const AUTH_RE = /invalid[_ ]?api[_ ]?key|authentication[_ ]?error|unauthorized|incorrect api key|invalid x-api-key|pass a valid api key|api key not valid/i;

export function classifyHttpError(status: number, bodyText: string, providerName: string): ProviderError {
  if (status >= 300 && status < 400) return new ProviderError(tr("Redirects are not allowed."), "redirect");
  if (status === 402) return new ProviderError(tr("No credit left."), "credit");
  if ((status === 400 || status === 403 || status === 429) && CREDIT_RE.test(bodyText)) {
    return new ProviderError(tr("No credit left."), "credit");
  }
  if (status === 401 || status === 403 || (status === 400 && AUTH_RE.test(bodyText))) {
    return new ProviderError(tr("This key is not valid."), "auth");
  }
  if (status === 429) return new ProviderError(tr("Too many requests, try again later."), "rate");
  return new ProviderError(tr("{name} did not answer.", { name: providerName }), "unreachable");
}

function embeddedError(json: unknown, providerName: string): ProviderError | null {
  if (!json || typeof json !== "object" || !("error" in json)) return null;
  const err = (json as { error?: unknown }).error;
  if (!err) return null;
  const text = typeof err === "string" ? err : JSON.stringify(err);
  if (CREDIT_RE.test(text)) return new ProviderError(tr("No credit left."), "credit");
  if (AUTH_RE.test(text)) return new ProviderError(tr("This key is not valid."), "auth");
  if (/rate[_ ]?limit|too many requests/i.test(text)) return new ProviderError(tr("Too many requests, try again later."), "rate");
  return new ProviderError(tr("{name} did not answer.", { name: providerName }), "unreachable");
}

export async function fetchProviderUsage(
  provider: ResolvedProvider,
  key: string,
  o: { fetchFn?: typeof fetch; timeoutMs?: number } = {}
): Promise<{ usage: ProviderUsage; authError?: string }> {
  const base = provider.api.replace(/\/+$/, "");
  const timeoutMs = o.timeoutMs ?? TEST_TIMEOUT_MS;

  if (provider.id === "openrouter") {
    try {
      const res = await safeFetch(
        `${base}/key`,
        { method: "GET", headers: buildHeaders("openai", key, false) },
        { providerName: provider.name, timeoutMs, fetchFn: o.fetchFn }
      );
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
          return { usage: { kind: "none" }, authError: classifyHttpError(res.status, text, provider.name).message };
        }
        return { usage: { kind: "none" } };
      }
      const parsed = JSON.parse(text) as { data?: Record<string, unknown> };
      const d = parsed?.data;
      if (!d || typeof d !== "object") return { usage: { kind: "none" } };
      const used = typeof d.usage === "number" && Number.isFinite(d.usage) ? d.usage : undefined;
      const limit = typeof d.limit === "number" && Number.isFinite(d.limit) ? d.limit : undefined;
      const remaining = typeof d.limit_remaining === "number" && Number.isFinite(d.limit_remaining) ? d.limit_remaining : undefined;
      if (limit !== undefined) {
        const u = used ?? 0;
        return { usage: { kind: "limit", used: u, limit, text: tr("{used} of {limit} used", { used: `$${u.toFixed(2)}`, limit: `$${limit.toFixed(2)}` }) } };
      }
      if (remaining !== undefined) {
        return { usage: { kind: "balance", text: tr("{amount} left", { amount: `$${remaining.toFixed(2)}` }) } };
      }
      if (used !== undefined) {
        return { usage: { kind: "balance", used, text: tr("{amount} used", { amount: `$${used.toFixed(2)}` }) } };
      }
      return { usage: { kind: "none" } };
    } catch (err) {
      if (err instanceof ProviderError && err.code === "redirect") {
        return { usage: { kind: "none" }, authError: err.message };
      }
      return { usage: { kind: "none" } };
    }
  }

  if (provider.id === "deepseek") {
    try {
      const res = await safeFetch(
        `${base}/user/balance`,
        { method: "GET", headers: buildHeaders("openai", key, false) },
        { providerName: provider.name, timeoutMs, fetchFn: o.fetchFn }
      );
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
          return { usage: { kind: "none" }, authError: classifyHttpError(res.status, text, provider.name).message };
        }
        return { usage: { kind: "none" } };
      }
      const parsed = JSON.parse(text) as { balance_infos?: { currency?: string; total_balance?: string | number }[] };
      const infos = Array.isArray(parsed?.balance_infos) ? parsed.balance_infos : [];
      const info = infos.find((x) => x?.currency === "USD") ?? infos[0];
      const bal = info ? Number(info.total_balance) : NaN;
      if (!Number.isFinite(bal)) return { usage: { kind: "none" } };
      const cur = info?.currency || "USD";
      const label = cur === "USD" ? tr("{amount} left", { amount: `$${bal.toFixed(2)}` }) : cur === "CNY" ? tr("{amount} left", { amount: `¥${bal.toFixed(2)}` }) : tr("{amount} left", { amount: `${bal.toFixed(2)} ${cur}` });
      return { usage: { kind: "balance", text: label } };
    } catch (err) {
      if (err instanceof ProviderError && err.code === "redirect") {
        return { usage: { kind: "none" }, authError: err.message };
      }
      return { usage: { kind: "none" } };
    }
  }

  return { usage: { kind: "none" } };
}

export async function testProviderKey(
  provider: ResolvedProvider,
  key: string,
  o: { fetchFn?: typeof fetch; timeoutMs?: number } = {}
): Promise<{ ok: boolean; error?: string; models?: ProviderModel[]; usage?: ProviderUsage }> {
  const base = provider.api.replace(/\/+$/, "");
  const timeoutMs = o.timeoutMs ?? TEST_TIMEOUT_MS;
  try {
    const res = await safeFetch(
      `${base}/models`,
      { method: "GET", headers: buildHeaders(provider.kind, key, false) },
      { providerName: provider.name, timeoutMs, fetchFn: o.fetchFn }
    );

    if (res.status === 404 || res.status === 405 || res.status === 501) {
      const cheap = cheapestModel(provider.models);
      if (!cheap) return { ok: false, error: tr("{name} did not answer.", { name: provider.name }) };
      const url = provider.kind === "anthropic" ? `${base}/messages` : `${base}/chat/completions`;
      const payload = {
        model: cheap.id,
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 1,
      };
      const chatRes = await safeFetch(
        url,
        { method: "POST", headers: buildHeaders(provider.kind, key, true), body: JSON.stringify(payload) },
        { providerName: provider.name, timeoutMs, fetchFn: o.fetchFn }
      );
      const chatText = await chatRes.text().catch(() => "");
      if (!chatRes.ok) {
        return { ok: false, error: scrubKey(classifyHttpError(chatRes.status, chatText, provider.name).message, key) };
      }
      try {
        const chatJson = JSON.parse(chatText) as unknown;
        const emb = embeddedError(chatJson, provider.name);
        if (emb) return { ok: false, error: scrubKey(emb.message, key) };
      } catch {
        return { ok: false, error: tr("{name} did not answer.", { name: provider.name }) };
      }
      return { ok: true };
    }

    const bodyText = await res.text().catch(() => "");
    if (!res.ok) {
      return { ok: false, error: scrubKey(classifyHttpError(res.status, bodyText, provider.name).message, key) };
    }
    let json: unknown;
    try {
      json = JSON.parse(bodyText);
    } catch {
      return { ok: false, error: tr("{name} did not answer.", { name: provider.name }) };
    }
    const emb = embeddedError(json, provider.name);
    if (emb) return { ok: false, error: scrubKey(emb.message, key) };
    const models = parseModelsList(json);

    // OpenRouter's /models list is public, so verify the key via /key as well.
    if (provider.id === "openrouter") {
      const check = await fetchProviderUsage(provider, key, o);
      if (check.authError) return { ok: false, error: scrubKey(check.authError, key) };
      return { ok: true, models, usage: check.usage };
    }
    return { ok: true, models };
  } catch (err) {
    if (err instanceof ProviderError) return { ok: false, error: scrubKey(err.message, key) };
    return { ok: false, error: tr("{name} did not answer.", { name: provider.name }) };
  }
}

// Bot's own instructions only (no name/about of the owner, no memory facts, no projects, no connectors).
export function buildExternalSystem(bots: Pick<Bot, "name" | "job" | "tone">[]): string {
  if (!bots.length) return DEFAULT_EXTERNAL_SYSTEM;
  if (bots.length === 1) {
    const b = bots[0];
    const tone = TONES[b.tone ?? "calm"].prompt;
    return [b.job ? `You are ${b.name}. ${b.job}` : `You are ${b.name}.`, tone, DEFAULT_EXTERNAL_SYSTEM].join("\n\n");
  }
  const list = bots.map((b) => `- ${b.name}: ${b.job || "Assistant."} ${TONES[b.tone ?? "calm"].prompt}`).join("\n");
  return [
    `Group chat with these bots:\n${list}\nPlay all bots. Let only bots speak that add value, at most once per reply. Start each part on a new line with "@${bots[0].name}:".`,
    DEFAULT_EXTERNAL_SYSTEM,
  ].join("\n\n");
}

export interface StreamChatResult {
  text: string;
  stopped: boolean;
  usage: { in: number; out: number } | null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

export async function streamProviderChat(o: {
  provider: ResolvedProvider;
  key: string;
  model: string;
  messages: FreeMessage[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): Promise<StreamChatResult> {
  const base = o.provider.api.replace(/\/+$/, "");
  const timeoutMs = o.timeoutMs ?? CHAT_TIMEOUT_MS;
  let text = "";
  let inTokens: number | null = null;
  let outTokens: number | null = null;
  const usageResult = (): { in: number; out: number } | null =>
    inTokens !== null || outTokens !== null ? { in: inTokens ?? 0, out: outTokens ?? 0 } : null;

  try {
    let res: Response;
    if (o.provider.kind === "anthropic") {
      const system = o.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const turns = o.messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content }));
      const payload = {
        model: o.model,
        max_tokens: 4096,
        stream: true,
        ...(system ? { system } : {}),
        messages: turns,
      };
      res = await safeFetch(
        `${base}/messages`,
        { method: "POST", headers: buildHeaders("anthropic", o.key, true), body: JSON.stringify(payload) },
        { providerName: o.provider.name, timeoutMs, signal: o.signal, fetchFn: o.fetchFn }
      );
    } else {
      const postOpenAi = (withUsage: boolean) =>
        safeFetch(
          `${base}/chat/completions`,
          {
            method: "POST",
            headers: buildHeaders("openai", o.key, true),
            body: JSON.stringify({
              model: o.model,
              messages: o.messages,
              stream: true,
              ...(withUsage ? { stream_options: { include_usage: true } } : {}),
            }),
          },
          { providerName: o.provider.name, timeoutMs, signal: o.signal, fetchFn: o.fetchFn }
        );
      res = await postOpenAi(true);
      // Some OpenAI-compatible servers reject stream_options with 400; retry once without it.
      if (res.status === 400) {
        const errText = await res.text().catch(() => "");
        if (/stream_options|extra[_ ]inputs|unknown[_ ]?(field|parameter)/i.test(errText)) {
          res = await postOpenAi(false);
        } else {
          throw classifyHttpError(400, errText, o.provider.name);
        }
      }
    }

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => "");
      throw classifyHttpError(res.status, errText, o.provider.name);
    }

    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("application/json")) {
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const emb = embeddedError(data, o.provider.name);
      if (emb) throw emb;
      if (o.provider.kind === "anthropic") {
        const blocks = Array.isArray(data?.content) ? (data!.content as { type?: string; text?: string }[]) : [];
        text = blocks.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("");
        const u = data?.usage as Record<string, unknown> | undefined;
        inTokens = num(u?.input_tokens);
        outTokens = num(u?.output_tokens);
      } else {
        const choices = Array.isArray(data?.choices) ? (data!.choices as { message?: { content?: unknown } }[]) : [];
        const c = choices[0]?.message?.content;
        if (typeof c === "string") text = c;
        const u = data?.usage as Record<string, unknown> | undefined;
        inTokens = num(u?.prompt_tokens ?? u?.input_tokens);
        outTokens = num(u?.completion_tokens ?? u?.output_tokens);
      }
      if (text) o.onDelta(text);
      if (!text.trim()) throw new Error(tr("{name} gave an empty answer.", { name: o.provider.name }));
      return { text, stopped: false, usage: usageResult() };
    }

    const decoder = new TextDecoder();
    const reader = res.body.getReader();
    let buffer = "";
    let finished = false;
    let sawEnd = false;

    while (!finished) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, "");
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        if (data === "[DONE]") {
          finished = true;
          break;
        }
        let chunk: Record<string, unknown>;
        try {
          chunk = JSON.parse(data) as Record<string, unknown>;
        } catch {
          continue;
        }
        const emb = embeddedError(chunk, o.provider.name);
        if (emb) throw emb;

        if (o.provider.kind === "anthropic") {
          if (chunk.type === "message_start") {
            const u = (chunk.message as { usage?: Record<string, unknown> } | undefined)?.usage;
            if (u) {
              const baseIn = num(u.input_tokens) ?? 0;
              const cacheCreate = num(u.cache_creation_input_tokens) ?? 0;
              const cacheRead = num(u.cache_read_input_tokens) ?? 0;
              inTokens = baseIn + cacheCreate + cacheRead;
              const out0 = num(u.output_tokens);
              if (out0 !== null) outTokens = out0;
            }
          } else if (chunk.type === "content_block_delta") {
            const d = chunk.delta as { type?: unknown; text?: unknown } | undefined;
            if (d?.type === "text_delta" && typeof d.text === "string" && d.text) {
              text += d.text;
              o.onDelta(d.text);
            }
          } else if (chunk.type === "message_delta") {
            const u = chunk.usage as Record<string, unknown> | undefined;
            const outVal = num(u?.output_tokens);
            if (outVal !== null) outTokens = outVal;
            const inVal = num(u?.input_tokens);
            if (inVal !== null && inTokens === null) inTokens = inVal;
          } else if (chunk.type === "message_stop") {
            finished = true;
            sawEnd = true;
          }
        } else {
          const choices = Array.isArray(chunk.choices) ? (chunk.choices as { delta?: { content?: unknown }; finish_reason?: unknown }[]) : [];
          const delta = choices[0]?.delta?.content;
          if (typeof delta === "string" && delta) {
            text += delta;
            o.onDelta(delta);
          }
          if (choices[0]?.finish_reason) sawEnd = true;
          const u = chunk.usage as Record<string, unknown> | undefined;
          if (u && typeof u === "object") {
            const pt = num(u.prompt_tokens ?? u.input_tokens);
            const ct2 = num(u.completion_tokens ?? u.output_tokens);
            if (pt !== null) inTokens = pt;
            if (ct2 !== null) outTokens = ct2;
          }
        }
      }
      if (done && !finished && !sawEnd) throw new Error(tr("{name} stopped halfway.", { name: o.provider.name }));
      if (done) break;
    }

    if (!text.trim()) throw new Error(tr("{name} gave an empty answer.", { name: o.provider.name }));
    return { text, stopped: false, usage: usageResult() };
  } catch (err) {
    if (o.signal.aborted) return { text, stopped: true, usage: usageResult() };
    const msg = err instanceof Error ? err.message : tr("{name} did not answer.", { name: o.provider.name });
    // The code stays with it: the chat tells a bad key from a full limit by it.
    throw new ProviderError(scrubKey(msg, o.key), err instanceof ProviderError ? err.code : "unreachable");
  }
}
