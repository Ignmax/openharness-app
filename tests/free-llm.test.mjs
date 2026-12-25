import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { buildFreeMessages, freeConfig, mayLeaveMac, parseFreeModels, runFree } from "../src/lib/free-llm.ts";
import { decideByRules } from "../src/lib/router.ts";
import { sanitizeErrorMessage } from "../src/lib/security.ts";

const PROJECTS = ["nordika", "home"].map((name) => ({ name, path: `/p/${name}`, group: "", mtimeMs: 0, agentsLocal: false }));
const may = (text, last = null) => mayLeaveMac(text, decideByRules(text, PROJECTS, last));

test("off without a key, and only a server on this Mac", () => {
  assert.equal(freeConfig({}), null);
  assert.equal(freeConfig({ FREELLMAPI_KEY: "k", FREELLMAPI_URL: "http://example.com/v1" }), null);
  assert.equal(freeConfig({ FREELLMAPI_KEY: "k", FREELLMAPI_URL: "http://127.0.0.1@example.com/v1" }), null);
  assert.equal(freeConfig({ FREELLMAPI_KEY: "k", FREELLMAPI_URL: "nonsense" }), null);
  assert.deepEqual(freeConfig({ FREELLMAPI_KEY: "k" }), { url: "http://127.0.0.1:3001/v1", key: "k" });
});

test("de gebruiker's own list: at most two single models", () => {
  assert.deepEqual(parseFreeModels([" mistral-small ", "", "mistral-small"]), ["mistral-small"]);
  assert.throws(() => parseFreeModels(["a", "b", "c"]), /at most 2/);
  for (const bad of ["auto", "auto:fast", "fusion", "claude-sonnet-4-5", "a b", "<x>"]) assert.throws(() => parseFreeModels([bad]), /single model/, bad);
  assert.throws(() => parseFreeModels("x"));
});

test("only a plain question may leave this Mac, whatever the thread's route is", () => {
  for (const t of ["wat is de hoofdstad van Peru", "leg fotosynthese uit"]) assert.equal(may(t), true, t);
  for (const t of [
    "wat staat er morgen in mijn agenda", // planning
    "maak nordika rustiger", // project
    "open mijn home app", // the router is not sure
    "fix de bug in mijn site", // build question without a project
    "mijn wachtwoord is geheim",
    "schrijf een offerte voor deze klant",
    "stuur dit naar jan@example.com",
    "bel 06 12 34 56 78 even",
  ]) assert.equal(may(t), false, t);
  assert.equal(may("ga verder", "nordika"), false);
});

test("Claude's part of the chat and personal rules are not sent", () => {
  const msg = (role, content, free) => ({ id: content, role, content, timestamp: "", ...(free === undefined ? {} : { route: { free } }) });
  const sent = buildFreeMessages(
    [msg("user", "secret q"), msg("assistant", "secret a"), msg("user", "open q"), msg("assistant", "open a", true), msg("user", "failed q"), msg("assistant", "Error", false)],
    "next"
  );
  assert.deepEqual(sent.slice(1).map((m) => m.content), ["open q", "open a", "next"]);
  assert.doesNotMatch(JSON.stringify(sent), /secret|failed|de gebruiker|15/);
});

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await fn({ url: `http://127.0.0.1:${server.address().port}/v1`, key: "test-key" });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const run = (config, extra = {}) =>
  runFree({ config, model: "m1", messages: [{ role: "user", content: "hi" }], signal: new AbortController().signal, onDelta: () => {}, ...extra });

test("streams an answer, also when a chunk is cut inside a letter", async () => {
  let seen;
  const deltas = [];
  const r = await withServer(
    async (req, res) => {
      let body = "";
      for await (const c of req) body += c;
      seen = { path: req.url, auth: req.headers.authorization, body: JSON.parse(body) };
      res.writeHead(200, { "Content-Type": "text/event-stream", "X-Routed-Via": "mistral/m1" });
      const raw = Buffer.from('data: {"choices":[{"delta":{"content":"één"}}]}\n\ndata: {"choices":[{"delta":{"content":" twee"}}]}\n\ndata: {"choices":[],"usage":{}}\n\ndata: [DONE]\n\n');
      const cut = raw.indexOf(0xc3) + 1;
      res.write(raw.subarray(0, cut));
      setTimeout(() => res.end(raw.subarray(cut)), 20);
    },
    (c) => run(c, { onDelta: (t) => deltas.push(t) })
  );
  assert.deepEqual(r, { text: "één twee", servedBy: "mistral/m1", stopped: false });
  assert.deepEqual(deltas, ["één", " twee"]);
  assert.equal(seen.path, "/v1/chat/completions");
  assert.equal(seen.auth, "Bearer test-key");
  assert.equal(seen.body.model, "m1");
});

test("errors are clear: refused, broken off, empty, not running", async () => {
  const sse = (s) => (_q, res) => res.writeHead(200).end(s);
  await assert.rejects(withServer((_q, res) => res.writeHead(503).end('{"error":{"message":"no key"}}'), run), /no key/);
  await assert.rejects(withServer((_q, res) => res.writeHead(502).end("<html>"), run), /status 502/);
  await assert.rejects(withServer(sse('data: {"choices":[{"delta":{"content":"half"}}]}\n\n'), run), /halfway/);
  await assert.rejects(withServer(sse('data: {"error":{"message":"limit"}}\n\n'), run), /limit/);
  await assert.rejects(withServer(sse("data: [DONE]\n\n"), run), /empty/);
  await assert.rejects(run({ url: "http://127.0.0.1:1/v1", key: "k" }), /not reachable/);
  assert.doesNotMatch(sanitizeErrorMessage("bad key freellmapi-abcdef123456"), /abcdef/);
});

test("Stop keeps what was already written", async () => {
  const stop = new AbortController();
  const r = await withServer(
    (_q, res) => res.writeHead(200).write('data: {"choices":[{"delta":{"content":"half"}}]}\n\n'),
    (c) => run(c, { signal: stop.signal, onDelta: () => stop.abort() })
  );
  assert.deepEqual(r, { text: "half", servedBy: "m1", stopped: true });
});
