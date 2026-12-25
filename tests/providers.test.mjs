import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { checkCommand, hardBlockReason, PRIVATE_DENY } from "../src/lib/guard.ts";
import { buildFreeMessages } from "../src/lib/free-llm.ts";
import { DEFAULT_FAVORITES, isApiModel, isPickModel, modelLabel, parseApiModel, parseFavorites } from "../src/lib/models.ts";
import { DEFAULT_BOTS } from "../src/lib/personal.ts";
import { cheapestModel, getCatalog, getCatalogProvider, getProviderDetail, searchCatalog, usableProviderApi } from "../src/lib/provider-catalog.ts";
import { buildExternalSystem, fetchProviderUsage, streamProviderChat, testProviderKey } from "../src/lib/provider-client.ts";
import { detectFound, probeLocalServer } from "../src/lib/provider-found.ts";
import { createKeyStore, keyHint, scrubKey, validateApiKey } from "../src/lib/provider-keys.ts";
import { createCliStore } from "../src/lib/cli-accounts.ts";
import { getProvidersOverview, handleProviderAction, mayUseExternalProvider, resolveConnectedProvider } from "../src/lib/provider-service.ts";
import { computeCostUsd, createUsageStore, monthKey } from "../src/lib/provider-usage.ts";
import { providerOf } from "../src/lib/providers.ts";

const FAKE_KEY = "fake-unit-test-token-value-9876";

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-providers-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

function sseResponse(chunks, status = 200) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { "Content-Type": "text/event-stream" } });
}

test("key validation: trimmed, 8..500 chars, no whitespace/control chars, never echoes key", () => {
  assert.equal(validateApiKey(`  ${FAKE_KEY}  `), FAKE_KEY);
  assert.equal(validateApiKey("12345678"), "12345678");
  assert.equal(validateApiKey("a".repeat(500)), "a".repeat(500));

  for (const bad of ["", "short", "1234567", "a".repeat(501), "has space 1234", "line\nbreak123", "ctrl\u0000char123", "tab\tchar1234", "non-ascii-é-123", null, 12345678]) {
    assert.throws(() => validateApiKey(bad), (err) => {
      if (typeof bad === "string" && bad.trim().length >= 5) {
        assert.ok(!err.message.includes(bad.trim()), "error must not echo the key");
      }
      return true;
    });
  }
});

test("key store: atomic mode 0600, hints are last 4 chars only, remove deletes key", () =>
  withTempDir((dir) => {
    const file = path.join(dir, "keys.json");
    const store = createKeyStore(file);
    assert.deepEqual(store.listHints(), []);
    assert.equal(store.get("openai"), null);

    const hint = store.set("openai", `  ${FAKE_KEY}  `);
    assert.equal(hint, "9876");
    assert.equal(keyHint(FAKE_KEY), "9876");

    const mode = fs.statSync(file).mode & 0o777;
    assert.equal(mode, 0o600);

    assert.deepEqual(store.get("openai"), { key: FAKE_KEY, local: false });
    const hints = store.listHints();
    assert.deepEqual(hints, [{ id: "openai", hint: "9876", local: false }]);
    assert.ok(!JSON.stringify(hints).includes(FAKE_KEY));

    store.setLocal("ollama");
    assert.deepEqual(store.get("ollama"), { key: "", local: true });
    assert.deepEqual(store.listHints().find((h) => h.id === "ollama"), { id: "ollama", hint: "", local: true });

    assert.equal(store.remove("openai"), true);
    assert.equal(store.get("openai"), null);
    assert.equal(store.remove("openai"), false);
  }));

test("catalog: loads providers, preserves exact api path, marks null api usable:false, orders best known first", () => {
  const all = getCatalog();
  assert.ok(all.length >= 300);

  const openai = getCatalogProvider("openai");
  const deepseek = getCatalogProvider("deepseek");
  const openrouter = getCatalogProvider("openrouter");
  const anthropic = getCatalogProvider("anthropic");
  const bedrock = getCatalogProvider("amazon-bedrock");
  const fireworks = getCatalogProvider("fireworks-ai");

  assert.equal(usableProviderApi(openai.api), "https://api.openai.com/v1");
  assert.equal(usableProviderApi(deepseek.api), "https://api.deepseek.com"); // no /v1 added
  assert.equal(usableProviderApi(openrouter.api), "https://openrouter.ai/api/v1");
  assert.equal(usableProviderApi(anthropic.api), "https://api.anthropic.com/v1");
  assert.equal(usableProviderApi(fireworks.api), "https://api.fireworks.ai/inference/v1"); // trailing slash trimmed
  assert.equal(usableProviderApi(bedrock.api), null);
  assert.equal(usableProviderApi("http://api.example.com/v1"), null);
  assert.equal(usableProviderApi("https://127.0.0.1/v1"), null);

  const empty = searchCatalog("");
  assert.equal(empty.length, all.length);
  assert.deepEqual(empty.slice(0, 5).map((r) => r.id), ["openai", "anthropic", "google", "openrouter", "deepseek"]);
  assert.equal(empty.find((r) => r.id === "amazon-bedrock").usable, false);

  const filtered = searchCatalog("open");
  assert.equal(filtered[0].id, "openai");
  assert.ok(filtered.some((r) => r.id === "openrouter"));

  const detail = getProviderDetail("openai");
  assert.equal(detail.usable, true);
  assert.ok(detail.models.length > 0);
  assert.equal(getProviderDetail("does-not-exist"), null);

  // Cheapest model skips embedding models with out: 0.
  const cheap = cheapestModel(openai.models);
  assert.ok(cheap && !/embed/i.test(cheap.id));
});

test("testProviderKey: OpenAI & Anthropic headers, fallback to 1-token chat, clear errors, no key leaked", async () => {
  const seen = [];
  const openai = { id: "openai", name: "OpenAI", kind: "openai", api: "https://api.openai.com/v1", models: [{ id: "gpt-6-luna", name: "GPT-6 Luna", in: 0.1, out: 0.5 }] };
  const anthropic = { id: "anthropic", name: "Anthropic", kind: "anthropic", api: "https://api.anthropic.com/v1", models: [{ id: "claude-haiku-5-5", name: "Claude Haiku 5.5", in: 0.1, out: 0.5 }] };

  const okOpenAi = await testProviderKey(openai, FAKE_KEY, {
    fetchFn: async (url, init) => {
      seen.push({ url: String(url), init });
      return new Response(JSON.stringify({ data: [{ id: "gpt-6-luna" }] }), { status: 200 });
    },
  });
  assert.equal(okOpenAi.ok, true);
  assert.equal(seen[0].url, "https://api.openai.com/v1/models");
  assert.equal(seen[0].init.redirect, "error");
  assert.equal(seen[0].init.headers.Authorization, `Bearer ${FAKE_KEY}`);

  // Anthropic headers + 404 on /models triggers 1-token /messages fallback.
  const anthCalls = [];
  const okAnthropic = await testProviderKey(anthropic, FAKE_KEY, {
    fetchFn: async (url, init) => {
      anthCalls.push({ url: String(url), init });
      if (String(url).endsWith("/models")) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify({ id: "msg_1", content: [{ type: "text", text: "ok" }] }), { status: 200 });
    },
  });
  assert.equal(okAnthropic.ok, true);
  assert.equal(anthCalls.length, 2);
  assert.equal(anthCalls[0].url, "https://api.anthropic.com/v1/models");
  assert.equal(anthCalls[0].init.headers["x-api-key"], FAKE_KEY);
  assert.ok(anthCalls[0].init.headers["anthropic-version"]);
  assert.equal(anthCalls[1].url, "https://api.anthropic.com/v1/messages");
  assert.equal(JSON.parse(anthCalls[1].init.body).max_tokens, 1);

  // Clear errors & zero key leakage even when upstream echoes the key.
  const cases = [
    [401, JSON.stringify({ error: { message: `Invalid key ${FAKE_KEY}` } }), "This key is not valid."],
    [402, JSON.stringify({ error: { message: `Out of funds for ${FAKE_KEY}` } }), "No credit left."],
    [429, JSON.stringify({ error: { message: `You exceeded your current quota (${FAKE_KEY})` } }), "No credit left."],
    [429, JSON.stringify({ error: { message: "Rate limit" } }), "Too many requests, try again later."],
    [503, `Server error ${FAKE_KEY}`, "OpenAI did not answer."],
  ];
  for (const [status, body, expected] of cases) {
    const res = await testProviderKey(openai, FAKE_KEY, {
      fetchFn: async () => new Response(body, { status }),
    });
    assert.equal(res.ok, false);
    assert.equal(res.error, expected);
    assert.ok(!JSON.stringify(res).includes(FAKE_KEY));
  }

  // Network error -> "<name> did not answer."
  const down = await testProviderKey(openai, FAKE_KEY, {
    fetchFn: async () => {
      throw new TypeError(`connect failed with ${FAKE_KEY}`);
    },
  });
  assert.equal(down.ok, false);
  assert.equal(down.error, "OpenAI did not answer.");
  assert.ok(!JSON.stringify(down).includes(FAKE_KEY));
});

test("redirects are refused on test, usage, local probe, and chat", async () => {
  const openai = { id: "openai", name: "OpenAI", kind: "openai", api: "https://api.openai.com/v1", models: [{ id: "gpt-6-luna", name: "GPT-6 Luna" }] };
  const redirectFetch = async (_url, init) => {
    assert.equal(init.redirect, "error");
    return new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } });
  };
  const redirectThrowFetch = async (_url, init) => {
    assert.equal(init.redirect, "error");
    const err = new TypeError("fetch failed");
    err.cause = new Error("unexpected redirect");
    throw err;
  };

  for (const fn of [redirectFetch, redirectThrowFetch]) {
    const t = await testProviderKey(openai, FAKE_KEY, { fetchFn: fn });
    assert.equal(t.ok, false);
    assert.match(t.error, /redirect/i);

    await assert.rejects(
      streamProviderChat({
        provider: openai,
        key: FAKE_KEY,
        model: "gpt-6-luna",
        messages: [{ role: "user", content: "hi" }],
        signal: new AbortController().signal,
        onDelta: () => {},
        fetchFn: fn,
      }),
      /redirect/i
    );
  }

  const localProbe = await probeLocalServer("ollama", { fetchFn: redirectFetch });
  assert.equal(localProbe.ok, false);
});

test("streaming chat: OpenAI and Anthropic SSE, abort, usage, and key scrubbing", async () => {
  const openai = { id: "openai", name: "OpenAI", kind: "openai", api: "https://api.openai.com/v1", models: [] };
  const deltas = [];
  const raw = new TextEncoder().encode(
    'data: {"choices":[{"delta":{"content":"één"}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":" twee"}}]}\n\n' +
    'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":30}}\n\n' +
    "data: [DONE]\n\n"
  );
  const cut = raw.indexOf(0xc3) + 1;
  const r1 = await streamProviderChat({
    provider: openai,
    key: FAKE_KEY,
    model: "gpt-6-luna",
    messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "hi" }],
    signal: new AbortController().signal,
    onDelta: (d) => deltas.push(d),
    fetchFn: async (url, init) => {
      assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
      assert.equal(init.redirect, "error");
      return sseResponse([raw.subarray(0, cut), raw.subarray(cut)]);
    },
  });
  assert.deepEqual(r1, { text: "één twee", stopped: false, usage: { in: 120, out: 30 } });
  assert.deepEqual(deltas, ["één", " twee"]);

  // Anthropic SSE with top-level system prompt and token usage.
  const anthropic = { id: "anthropic", name: "Anthropic", kind: "anthropic", api: "https://api.anthropic.com/v1", models: [] };
  let anthBody;
  const aDeltas = [];
  const r2 = await streamProviderChat({
    provider: anthropic,
    key: FAKE_KEY,
    model: "claude-haiku-5-5",
    messages: [{ role: "system", content: "Bot instructions." }, { role: "user", content: "hi" }],
    signal: new AbortController().signal,
    onDelta: (d) => aDeltas.push(d),
    fetchFn: async (url, init) => {
      assert.equal(String(url), "https://api.anthropic.com/v1/messages");
      assert.equal(init.headers["x-api-key"], FAKE_KEY);
      assert.ok(init.headers["anthropic-version"]);
      anthBody = JSON.parse(init.body);
      return sseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":80,"output_tokens":1}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hallo"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":15}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]);
    },
  });
  assert.equal(anthBody.system, "Bot instructions.");
  assert.deepEqual(anthBody.messages, [{ role: "user", content: "hi" }]);
  assert.deepEqual(r2, { text: "Hallo", stopped: false, usage: { in: 80, out: 15 } });
  assert.deepEqual(aDeltas, ["Hallo"]);

  // Key scrubbed from any error string.
  assert.ok(!scrubKey(`Failed with ${FAKE_KEY} and x-api-key: ${FAKE_KEY}`, FAKE_KEY).includes(FAKE_KEY));

  // Abort keeps partial text and marks stopped:true.
  const ac = new AbortController();
  const r3 = await streamProviderChat({
    provider: openai,
    key: FAKE_KEY,
    model: "gpt-6-luna",
    messages: [{ role: "user", content: "hi" }],
    signal: ac.signal,
    onDelta: () => ac.abort(),
    fetchFn: async (_url, init) => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"part"}}]}\n\n'));
          init.signal.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    },
  });
  assert.equal(r3.stopped, true);
  assert.equal(r3.text, "part");
});

test("usage: OpenRouter /key, DeepSeek /user/balance, others none, monthly token & cost tracking", () =>
  withTempDir(async (dir) => {
    const or = { id: "openrouter", name: "OpenRouter", kind: "openai", api: "https://openrouter.ai/api/v1", models: [] };
    const ds = { id: "deepseek", name: "DeepSeek", kind: "openai", api: "https://api.deepseek.com", models: [] };
    const oa = { id: "openai", name: "OpenAI", kind: "openai", api: "https://api.openai.com/v1", models: [] };

    const u1 = await fetchProviderUsage(or, FAKE_KEY, {
      fetchFn: async (url) => {
        assert.equal(String(url), "https://openrouter.ai/api/v1/key");
        return new Response(JSON.stringify({ data: { usage: 1.5, limit: 10, limit_remaining: 8.5 } }), { status: 200 });
      },
    });
    assert.deepEqual(u1.usage, { kind: "limit", used: 1.5, limit: 10, text: "$1.50 of $10.00 used" });

    const u2 = await fetchProviderUsage(ds, FAKE_KEY, {
      fetchFn: async (url) => {
        assert.equal(String(url), "https://api.deepseek.com/user/balance");
        return new Response(JSON.stringify({ is_available: true, balance_infos: [{ currency: "USD", total_balance: "4.25" }] }), { status: 200 });
      },
    });
    assert.deepEqual(u2.usage, { kind: "balance", text: "$4.25 left" });

    const u3 = await fetchProviderUsage(oa, FAKE_KEY);
    assert.deepEqual(u3.usage, { kind: "none" });

    // Monthly usage file & catalogue pricing.
    const store = createUsageStore(path.join(dir, "provider-usage.json"));
    const dec = new Date(2026, 11, 23);
    const jan = new Date(2027, 0, 2);
    assert.equal(monthKey(dec), "2026-12");
    assert.equal(computeCostUsd(1_000_000, 500_000, { in: 2, out: 10 }), 7);
    assert.equal(computeCostUsd(1000, 500, undefined), null);

    store.record("openai", 1000, 500, computeCostUsd(1000, 500, { in: 2, out: 10 }), dec);
    store.record("openai", 2000, 1000, computeCostUsd(2000, 1000, { in: 2, out: 10 }), dec);
    const decTotal = store.get("openai", dec);
    assert.equal(decTotal.in, 3000);
    assert.equal(decTotal.out, 1500);
    assert.ok(Math.abs(decTotal.cost - 0.021) < 1e-9);
    assert.deepEqual(store.get("openai", jan), { in: 0, out: 0, cost: null });

    store.record("ollama", 500, 200, null, dec);
    assert.deepEqual(store.get("ollama", dec), { in: 500, out: 200, cost: null });
  }));

test("service actions: test saves nothing, save tests first, browser cannot pass url, use connects local server, remove drops key", () =>
  withTempDir(async (dir) => {
    const keys = createKeyStore(path.join(dir, "keys.json"));
    const usage = createUsageStore(path.join(dir, "provider-usage.json"));
    const statusCache = new Map();
    const urls = [];

    const fakeFetch = async (url, init) => {
      urls.push(String(url));
      if (String(url) === "https://api.openai.com/v1/models") {
        if (init.headers.Authorization === `Bearer ${FAKE_KEY}`) {
          return new Response(JSON.stringify({ data: [{ id: "gpt-6-luna" }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 });
      }
      if (String(url) === "http://127.0.0.1:11434/v1/models") {
        return new Response(JSON.stringify({ data: [{ id: "llama3.2:latest" }] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };
    const cli = createCliStore(path.join(dir, "cli-accounts.json"), path.join(dir, "accounts"));
    const deps = { keys, usage, statusCache, fetchFn: fakeFetch, cli };

    // Attempting to inject a custom api URL is ignored; only the catalogue address is called.
    const t = await handleProviderAction({ action: "test", id: "openai", key: FAKE_KEY, api: "https://evil.example/v1" }, deps);
    assert.deepEqual(t.body, { ok: true });
    assert.equal(keys.get("openai"), null); // test saves nothing
    assert.ok(urls.every((u) => u.startsWith("https://api.openai.com/v1")));

    // Save rejects invalid key and saves nothing.
    const badSave = await handleProviderAction({ action: "save", id: "openai", key: "wrong-key-value-1234" }, deps);
    assert.equal(badSave.body.ok, false);
    assert.equal(badSave.body.error, "This key is not valid.");
    assert.equal(keys.get("openai"), null);

    // Save persists valid key; overview never exposes the key, only last 4 chars.
    const goodSave = await handleProviderAction({ action: "save", id: "openai", key: FAKE_KEY }, deps);
    assert.deepEqual(goodSave.body, { ok: true, account: "main" });
    assert.ok(!JSON.stringify(goodSave).includes(FAKE_KEY));

    // Unusable provider (no api address) cannot be saved.
    const unusable = await handleProviderAction({ action: "save", id: "amazon-bedrock", key: FAKE_KEY }, deps);
    assert.equal(unusable.body.ok, false);

    // Connect running local Ollama server without a key.
    const useOllama = await handleProviderAction({ action: "use", id: "ollama" }, deps);
    assert.deepEqual(useOllama.body, { ok: true });

    const overview = await getProvidersOverview({
      ...deps,
      found: {
        homeDir: "/Users/fake",
        existsSync: (p) => p === "/Users/fake/.local/bin/claude" || p === "/opt/homebrew/bin/codex",
        getClaudeAuth: async () => ({ loggedIn: true }),
      },
    });
    assert.ok(!JSON.stringify(overview).includes(FAKE_KEY));
    const connOpenAi = overview.connected.find((c) => c.id === "openai");
    assert.equal(connOpenAi.hint, "9876");
    assert.equal(connOpenAi.ok, true);
    assert.equal(connOpenAi.api, "https://api.openai.com/v1");
    assert.ok(connOpenAi.models.length > 0);
    const connOllama = overview.connected.find((c) => c.id === "ollama");
    assert.equal(connOllama.hint, "");
    assert.deepEqual(connOllama.models, [{ id: "llama3.2:latest", name: "llama3.2:latest" }]);
    assert.deepEqual(overview.found.find((f) => f.id === "claude"), { id: "claude", name: "Claude", kind: "cli", state: "signed-in", cli: { id: "claude", state: "on" }, api: { id: "anthropic", name: "Anthropic" } });
    assert.deepEqual(overview.found.find((f) => f.id === "codex"), { id: "codex", name: "Codex", kind: "cli", state: "installed", cli: { id: "codex-cli", state: "off" }, api: { id: "openai", name: "OpenAI" } });
    assert.deepEqual(overview.found.find((f) => f.id === "ollama"), { id: "ollama", name: "Ollama", kind: "server", state: "running", models: [{ id: "llama3.2:latest", name: "llama3.2:latest" }] });

    // Installed but signed out is never shown as connected.
    const signedOut = await getProvidersOverview({ ...deps, found: { homeDir: "/Users/fake", existsSync: (p) => p === "/Users/fake/.local/bin/claude", getClaudeAuth: async () => ({ loggedIn: false }) } });
    assert.deepEqual(signedOut.found.find((f) => f.id === "claude").cli, { id: "claude", state: "sign-in" });

    // Refresh updates status and usage for both remote and local providers.
    const refOpenAi = await handleProviderAction({ action: "refresh", id: "openai" }, deps);
    assert.deepEqual(refOpenAi.body, { ok: true, usage: { kind: "none" } });
    const refOllama = await handleProviderAction({ action: "refresh", id: "ollama" }, deps);
    assert.deepEqual(refOllama.body, { ok: true, usage: { kind: "none" } });
    const refMissing = await handleProviderAction({ action: "refresh", id: "anthropic" }, deps);
    assert.equal(refMissing.body.ok, false);

    // Connected provider resolves for chatting; remove clears key and resolution.
    assert.ok(resolveConnectedProvider("openai", keys));
    const rm = await handleProviderAction({ action: "remove", id: "openai" }, deps);
    assert.deepEqual(rm.body, { ok: true });
    assert.equal(resolveConnectedProvider("openai", keys), null);
  }));

test("detectFound: checks only the 4 Mac dirs and local ports within 500ms", async () => {
  const checkedPaths = [];
  const probedUrls = [];
  const found = await detectFound({
    homeDir: "/Users/test",
    existsSync: (p) => {
      checkedPaths.push(p);
      return p === "/opt/homebrew/bin/gemini" || p === "/Applications/LM Studio.app";
    },
    fetchFn: async (url) => {
      probedUrls.push(String(url));
      throw new TypeError("connection refused");
    },
    timeoutMs: 500,
  });
  assert.ok(
    checkedPaths.every(
      (p) =>
        p.startsWith("/Users/test/.local/bin/") ||
        p.startsWith("/opt/homebrew/bin/") ||
        p.startsWith("/usr/local/bin/") ||
        p.startsWith("/Applications/")
    )
  );
  assert.deepEqual(probedUrls.sort(), ["http://127.0.0.1:11434/v1/models", "http://127.0.0.1:1234/v1/models"]);
  assert.deepEqual(found, [
    { id: "gemini", name: "Gemini", kind: "cli", state: "installed", cli: { id: "gemini", state: "unsupported", reason: "Gemini CLI is not supported yet" }, api: { id: "google", name: "Google" } },
    { id: "lmstudio", name: "LM Studio", kind: "server", state: "installed" },
  ]);
});

test("model id parsing: api:<provider>/<model> with slashes, picks, favourites, and labels", () => {
  assert.deepEqual(parseApiModel("api:openai/gpt-6-luna"), { providerId: "openai", modelId: "gpt-6-luna" });
  assert.deepEqual(parseApiModel("api:openrouter/anthropic/claude-opus-5.6"), {
    providerId: "openrouter",
    modelId: "anthropic/claude-opus-5.6",
  });
  assert.deepEqual(parseApiModel("api:fireworks-ai/accounts/fireworks/models/deepseek-v4p1-flash-1214"), {
    providerId: "fireworks-ai",
    modelId: "accounts/fireworks/models/deepseek-v4p1-flash-1214",
  });
  assert.deepEqual(parseApiModel("api:wafer.ai/Kimi-K3.1-Pro"), { providerId: "wafer.ai", modelId: "Kimi-K3.1-Pro" });
  assert.deepEqual(parseApiModel("api:ollama/llama3.2:latest"), { providerId: "ollama", modelId: "llama3.2:latest" });

  for (const bad of ["api:", "api:openai", "api:openai/", "api:/gpt-6", "api:openai//gpt-6", "api:../etc/passwd", "api:OpenAI/gpt-6", "api:openai/has space", "free:mistral", "claude-sonnet-5-6"]) {
    assert.equal(parseApiModel(bad), null, bad);
    assert.equal(isApiModel(bad), false, bad);
  }

  assert.equal(isPickModel("api:openai/gpt-6-luna"), true);
  assert.equal(isPickModel("api:openrouter/anthropic/claude-opus-5.6"), true);
  assert.equal(isPickModel("api:bad"), false);
  assert.deepEqual(
    parseFavorites(["api:openai/gpt-6-luna", "api:openrouter/anthropic/claude-opus-5.6", "auto", "api:bad"]),
    ["api:openai/gpt-6-luna", "api:openrouter/anthropic/claude-opus-5.6"]
  );
  assert.deepEqual(parseFavorites("not-an-array"), DEFAULT_FAVORITES);

  assert.equal(modelLabel("api:openai/gpt-6-luna"), "gpt-6-luna");
  assert.equal(modelLabel("api:openrouter/anthropic/claude-opus-5.6"), "anthropic/claude-opus-5.6");
  assert.equal(providerOf("api:openai/gpt-6-luna"), null);
  assert.equal(providerOf("claude-sonnet-5-6"), "claude");
});

test("privacy gate: connectors, project chats, private words and build questions stay on Claude", () => {
  const projects = [{ name: "studio-nova", path: "/p/studio-nova", group: "", mtimeMs: 0, agentsLocal: false }];
  const pipThread = { id: "bot-pip", title: "Pip", kind: "side", bots: ["pip"], updatedAt: "", messages: [] };
  const mossThread = { id: "bot-moss", title: "Moss", kind: "side", bots: ["moss"], updatedAt: "", messages: [] }; // has calendar connector
  const projectThread = { ...pipThread, id: "chat-p", projectId: "p1" };

  // Plain question to connector-free bot may go to external provider.
  assert.equal(
    mayUseExternalProvider({ thread: pipThread, bots: DEFAULT_BOTS, content: "Leg fotosynthese uit", projects, threads: [pipThread] }),
    true
  );

  // Connector bot and project thread always stay on Claude.
  assert.equal(
    mayUseExternalProvider({ thread: mossThread, bots: DEFAULT_BOTS, content: "Leg fotosynthese uit", projects, threads: [mossThread] }),
    false
  );
  assert.equal(
    mayUseExternalProvider({ thread: projectThread, bots: DEFAULT_BOTS, content: "Leg fotosynthese uit", projects, threads: [projectThread] }),
    false
  );

  // Private words, contact info, project names, calendar and build questions stay on Claude.
  for (const msg of [
    "mijn wachtwoord is abc",
    "stuur een factuur naar de klant",
    "mail dit naar iemand@example.com",
    "bel 06 12 34 56 78",
    "wat staat er morgen in mijn agenda",
    "werk aan studio nova",
    "fix de bug in mijn website",
  ]) {
    assert.equal(
      mayUseExternalProvider({ thread: pipThread, bots: DEFAULT_BOTS, content: msg, projects, threads: [pipThread] }),
      false,
      msg
    );
  }

  // External system prompt carries only the bot's own instructions, never Claude history or personal profile.
  const sys = buildExternalSystem([DEFAULT_BOTS[1]]);
  assert.match(sys, /Pip/);
  assert.match(sys, /Explains school work/);
  assert.doesNotMatch(sys, /de gebruiker|MEMORY|Obsidian/);
  const msgs = buildFreeMessages(
    [
      { id: "1", role: "user", content: "claude secret", timestamp: "" },
      { id: "2", role: "assistant", content: "claude answer", timestamp: "" },
      { id: "3", role: "user", content: "open q", timestamp: "" },
      { id: "4", role: "assistant", content: "open a", timestamp: "", route: { project: null, profile: "licht", model: "api:openai/gpt-6-luna", by: "regels", free: true } },
    ],
    "next q",
    sys
  );
  assert.equal(msgs[0].role, "system");
  assert.equal(msgs[0].content, sys);
  assert.deepEqual(msgs.slice(1).map((m) => m.content), ["open q", "open a", "next q"]);
  assert.ok(!JSON.stringify(msgs).includes("claude secret"));
});

test("guard blocks reading data/keys.json via tools, symlinks, globs, and shell commands", () =>
  withTempDir((dir) => {
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "keys.json"), "{}", { mode: 0o600 });
    fs.symlinkSync(dataDir, path.join(dir, "link"));

    assert.ok(PRIVATE_DENY.includes("Read(//**/data/keys.json)"));
    assert.equal(hardBlockReason("Read", { file_path: "data/keys.json" }, dir), "API keys");
    assert.equal(hardBlockReason("Read", { file_path: path.join(dir, "data", "keys.json") }, dir), "API keys");
    assert.equal(hardBlockReason("Read", { file_path: "keys.json" }, dataDir), "API keys");
    assert.equal(hardBlockReason("Read", { file_path: "link/keys.json" }, dir), "API keys");
    assert.equal(hardBlockReason("Grep", { pattern: "key", path: "data/keys.json" }, dir), "API keys");
    assert.equal(hardBlockReason("Glob", { pattern: "data/keys*" }, dir), "API keys");

    for (const cmd of [
      "cat data/keys.json",
      "cat ./data/keys.json",
      "cd data && cat keys.json",
      "cat data/*.json",
      "cat data/k?ys.json",
      "cat link/keys.json",
      "python3 -c \"print(open('data/keys.json').read())\"",
      "git show HEAD:data/keys.json",
    ]) {
      assert.equal(checkCommand(cmd, dir), "API keys", cmd);
    }

    // Ordinary source files remain allowed.
    assert.equal(hardBlockReason("Read", { file_path: "src/lib/provider-keys.ts" }, dir), null);
    assert.equal(checkCommand("cat src/lib/provider-keys.ts", dir), null);
  }));
