// Own connectors through the real routes and store, with a fake claude that does talk MCP to a fake server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { startHttp } from "./connectors-fake-mcp.mjs";

const src = new URL("../src/", import.meta.url).pathname;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "next/server") return next("next/server.js", ctx);
    const base = spec.startsWith("@/") ? src + spec.slice(2) : spec.startsWith(".") && ctx.parentURL?.includes("/src/") ? new URL(spec, ctx.parentURL).pathname : null;
    const file = base && [base, `${base}.ts`, `${base}/index.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    return next(file ? pathToFileURL(file).href : spec, ctx);
  },
});

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-hub-")));
const log = path.join(home, "log.jsonl");
fs.mkdirSync(path.join(home, ".local/bin"), { recursive: true });
// Answers mcp_status the way claude 2.1.355 does (measured 24-12), also with the headers in it. A refused key is
// "connected" with no tools (measured 25-12). A message "use <tool>"
// becomes a call of that tool: first the hook, then, when the hook says "ask", the question for permission.
fs.writeFileSync(
  path.join(home, ".local/bin/claude"),
  `#!${process.execPath}
const fs = require("fs"), cp = require("child_process"), rl = require("readline");
if (process.argv.includes("auth")) { console.log('{"loggedIn":true}'); process.exit(0); }
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const argv = process.argv.slice(2);
const given = argv[argv.indexOf("--mcp-config") + 1] || "";
const text = given.startsWith("/") ? fs.readFileSync(given, "utf8") : given.startsWith("{") ? given : '{"mcpServers":{}}';
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, argv, file: given.startsWith("/") ? given : null, config: JSON.parse(text), mode: given.startsWith("/") ? fs.statSync(given).mode & 0o777 : 0, env: { cloud: process.env.ENABLE_CLAUDEAI_MCP_SERVERS, wait: process.env.MCP_CONNECTION_NONBLOCKING } }) + "\\n");
const servers = Object.entries(JSON.parse(text).mcpServers).map(([name, c]) => ({ name, status: "pending", config: c }));
const rpc = (id, method) => JSON.stringify({ jsonrpc: "2.0", id, method, params: {} });
for (const s of servers) {
  if (s.config.url) (async () => {
    const post = async (m) => { const r = await fetch(s.config.url, { method: "POST", headers: { "content-type": "application/json", ...s.config.headers }, body: m }); if (!r.ok) throw new Error(r.status === 401 ? "Server rejected the configured Authorization header (HTTP 401)" : "Error POSTing: " + await r.text()); return r.json(); };
    try { await post(rpc(1, "initialize")); s.tools = (await post(rpc(2, "tools/list"))).result.tools; s.status = "connected"; } catch (e) { if (/401/.test(e.message)) { s.tools = []; s.status = "connected"; } else { s.status = "failed"; s.error = e.message; } }
  })();
  else {
    const c = cp.spawn(s.config.command, s.config.args, { env: { ...process.env, ...s.config.env } });
    c.on("exit", () => { if (s.status === "pending") { s.status = "failed"; s.error = "Connection closed"; } });
    rl.createInterface({ input: c.stdout }).on("line", (l) => { const m = JSON.parse(l); if (m.id === 2) { s.tools = m.result.tools; s.status = "connected"; } });
    c.stdin.on("error", () => {});
    c.stdin.write(rpc(1, "initialize") + "\\n" + rpc(2, "tools/list") + "\\n");
  }
}
const done = (text) => out({ type: "result", subtype: "success", session_id: "11111111-1111-1111-1111-111111111111", result: text, is_error: false });
let tool;
rl.createInterface({ input: process.stdin }).on("close", () => process.exit(0)).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: m.request.subtype === "mcp_status" ? { mcpServers: servers } : {} } });
  if (m.type === "control_response") {
    const r = m.response.response;
    if (m.response.request_id === "h") return r.hookSpecificOutput?.permissionDecision === "ask" ? out({ type: "control_request", request_id: "p", request: { subtype: "can_use_tool", tool_name: tool, tool_use_id: "t1", input: { to: "all" } } }) : done("ran without asking");
    if (m.response.request_id === "p") return done(r.behavior === "allow" ? "allowed " + JSON.stringify(r.updatedInput) : "refused " + r.message);
    return;
  }
  if (m.type !== "user") return;
  const said = m.message.content.split("\\n").at(-1); // earlier chats can stand in front of it
  if (said.includes("break")) { out({ type: "result", is_error: true, session_id: "11111111-1111-1111-1111-111111111111", result: "bad header " + JSON.stringify(servers.map((s) => s.config)) }); return; }
  const use = /use (mcp__\\S+)/.exec(said);
  if (!use) return done("hello");
  tool = use[1];
  out({ type: "control_request", request_id: "h", request: { subtype: "hook_callback", callback_id: "kompas_guard", input: { hook_event_name: "PreToolUse", tool_name: tool, tool_use_id: "t1", cwd: process.cwd(), tool_input: { to: "all" } } } });
});
`,
  { mode: 0o755 },
);
const realHome = process.env.HOME;
process.env.HOME = home;
delete process.env.MCP_CONNECTION_NONBLOCKING; // set when the tests themselves run inside claude
process.env.OPENHARNESS_DATA = path.join(home, "data");

const chatApi = await import("@/app/api/chat/route");
const personalApi = await import("@/app/api/personal/route");
const api = await import("@/app/api/connectors/route");
const C = await import("@/lib/claude");
const hub = await import("@/lib/connectors");
const { approvals } = await import("@/lib/approvals");
const { loadState, updateState } = await import("@/lib/store");

const TOKEN = "tok-abcdef123456";
const LOCAL = { key: "fake", name: "Fake", paths: [process.execPath], args: [path.join(import.meta.dirname, "connectors-fake-mcp.mjs")], secrets: ["FAKE_TOKEN"] };
hub.LOCAL_SERVERS.push(LOCAL, { ...LOCAL, key: "missing", paths: ["/nope/x"] });
const web = await startHttp({ token: TOKEN });
test.after(async () => {
  C.stopAllWarm();
  await web.close();
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
});

const FILE = path.join(home, "data", "connectors.json");
const RUN = path.join(home, "data", "connector-run");
const loopback = { check: async (u) => u, redirect: async () => {}, open: http.request }; // only here: the real check refuses it (last test)
const act = (a, deps = loopback) => hub.connectorAction(a, deps);
const post = async (route, body) => {
  const res = await route.POST(new Request("http://127.0.0.1:3000/api/x", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const get = async () => (await (await api.GET()).json()).connectors;
const one = async (id) => (await get()).find((c) => c.id === id);
const log_ = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const starts = () => log_().filter((l) => l.argv.includes("--permission-prompts"));
updateState((s) => void s.bots.push({ id: "second", name: "Second", shape: 0, color: 0, job: "", connectors: [] })); // a new installation has one bot
const bot = loadState().bots[0].id;
const link = (connectors) => post(personalApi, { action: "bot.save", id: bot, connectors });
let n = 0;
const chat = (more = {}) => (updateState((s) => void s.threads.push({ id: `c${++n}`, title: "c", kind: "side", bots: [bot], updatedAt: "x", messages: [], ...more })), `c${n}`);
async function say(threadId, content, onCard) {
  const { body } = await post(chatApi, { threadId, content });
  const res = await chatApi.GET(new Request(`http://127.0.0.1:3000/api/chat?message=${body.messageId}`));
  const cards = [];
  let answer = "";
  let buf = "";
  for await (const part of res.body) {
    buf += Buffer.from(part).toString();
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
      if (!buf.slice(0, i)) continue;
      const ev = JSON.parse(buf.slice(0, i));
      if (ev.type === "approval") (cards.push(ev.approval), await onCard?.(ev.approval));
      if (ev.type === "done") answer = ev.thread.messages.at(-1);
    }
  }
  return { answer: answer.content, note: answer.route?.note, cards };
}
const approve = (a) => void approvals.decide(a.id, true);

test("no own server: nothing is written and claude starts as always", async () => {
  await link([]);
  await say(chat(), "hi");
  const s = starts().at(-1);
  assert.equal(s.argv[s.argv.indexOf("--mcp-config") + 1], '{"mcpServers":{}}');
  assert.deepEqual(s.env, { cloud: "false" });
  assert.deepEqual(await get(), []);
  assert.ok(!fs.existsSync(FILE) && !fs.existsSync(RUN));
  assert.deepEqual(hub.connectorDeny(), [], "a Code chat keeps its arguments too");
});

let id;
test("add over http, test it, and never see the key again", async () => {
  const made = await act({ action: "add", kind: "http", name: " No\u202etes\n", url: `${web.url}?key=query-secret-1`, headers: { Authorization: `Bearer ${TOKEN}` } });
  id = made.id;
  assert.match(id, /^cx_[a-f0-9]{12}$/);
  const v = await one(id);
  assert.deepEqual({ ...v, id: 0 }, { id: 0, name: "No tes", kind: "http", url: `${new URL(web.url).origin}/…`, enabled: true, hasSecret: true, headerNames: ["Authorization"], reads: "ask", writes: "ask", allowTools: [], lastTest: null });
  const tested = await act({ action: "test", id });
  assert.deepEqual((await one(id)).lastTest, { at: tested.connectors[0].lastTest.at, ok: true, tools: ["list_x", "a.b", "send_mail"] });
  for (const f of [FILE, ...fs.readdirSync(RUN).map((f) => path.join(RUN, f))]) assert.equal(fs.statSync(f).mode & 0o777, 0o600, f);
  assert.deepEqual(hub.connectorDeny(), [`Read(/${FILE})`, `Read(/${FILE}.*)`, `Read(/${RUN}/**)`]);
  const run = log_().at(-1);
  assert.equal(run.mode, 0o600);
  assert.equal(run.env.cloud, "false");
  assert.ok(run.argv.includes("--strict-mcp-config") && Object.keys(run.config.mcpServers[id]).join() === "type,url");
  assert.match(run.config.mcpServers[id].url, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}$/, "claude gets the relay, not the address or the key");
  assert.ok(web.seen.every((r) => r.headers.authorization === `Bearer ${TOKEN}` && r.url === "/mcp?key=query-secret-1"));
  for (const text of [JSON.stringify(made), JSON.stringify(tested), JSON.stringify(await get()), JSON.stringify(log_().map((l) => l.argv))]) assert.ok(!/tok-abcdef|query-secret/.test(text), text);
});

test("add and test a program on this Mac: only from the list, only after a yes", async () => {
  assert.deepEqual(hub.listConnectors().local.filter((l) => l.key !== "github"), [{ key: "fake", name: "Fake", command: `${process.execPath} ${LOCAL.args[0]}`, secrets: ["FAKE_TOKEN"] }]);
  const add = (more) => post(api, { action: "add", kind: "stdio", local: "fake", headers: { FAKE_TOKEN: "local-secret-value" }, consent: true, ...more });
  for (const bad of [{ consent: undefined }, { consent: "true" }, { local: "missing" }, { local: "__proto__" }, { local: undefined, command: "/bin/sh", args: ["-c", "id"] }, { headers: { PATH: "/tmp" } }, { headers: { NODE_OPTIONS: "--require /tmp/x" } }]) assert.equal((await add(bad)).status, 400, JSON.stringify(bad));
  const { body } = await add({ command: "/bin/sh", args: ["-c", "id"] });
  await post(api, { action: "test", id: body.id });
  assert.deepEqual((await one(body.id)).lastTest.tools, ["list_x", "a.b", "send_mail"]);
  assert.equal(log_().at(-1).config.mcpServers[body.id].command, process.execPath);
  assert.ok(!JSON.stringify(await get()).includes("local-secret-value"));
  await post(api, { action: "save", id: body.id, headers: { FAKE_TOKEN: "wrong-value" } });
  await post(api, { action: "test", id: body.id });
  assert.equal((await one(body.id)).lastTest.ok, false);
  await post(api, { action: "delete", id: body.id });
});

test("a wrong key, a server that hangs and an error that repeats the key", async () => {
  const silent = await startHttp({ silent: true });
  const echo = await startHttp({ echo: true });
  const tryOut = async (url, headers, more) => {
    const { id } = await act({ action: "add", kind: "http", name: "T", url, headers });
    await act({ action: "test", id }, { ...loopback, ...more });
    const { lastTest } = await one(id);
    await act({ action: "delete", id });
    assert.equal(lastTest.ok, false);
    return lastTest.error;
  };
  assert.match(await tryOut(web.url, { Authorization: "Bearer wrong-token-1" }), /refused this key/);
  assert.match(await tryOut(web.url), /wants a sign-in/);
  assert.match(await tryOut(silent.url, undefined, { timeoutMs: 1200 }), /did not answer in time/);
  const said = await tryOut(echo.url, { Authorization: `Bearer ${TOKEN}` });
  assert.match(said, /REDACTED/);
  assert.ok(!said.includes(TOKEN));
  await Promise.all([silent.close(), echo.close()]);
  const pid = log_().at(-1).pid;
  const alive = () => { try { return process.kill(pid, 0); } catch { return false; } };
  for (let i = 0; i < 200 && alive(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(!alive(), "the test process is gone");
});

test("what is not valid is refused, with a message that does not repeat it", async () => {
  const add = (more) => act({ action: "add", kind: "http", name: "N", url: web.url, ...more });
  for (const headers of [{ Host: "x" }, { "Content-Length": "1" }, { "X Y": "1" }, { __proto__x: "1" }, { A: "" }, { A: "secret-1\r\nB: 2" }, { A: "secret-1 ${HOME}" }, { A: "Bearer {api_key}" }, { A: 5 }, [1], "x", Object.fromEntries([..."abcdefghijk"].map((k) => [k, "1"]))])
    await assert.rejects(add({ headers }), (e) => e instanceof hub.ConnectorError && !e.message.includes("secret-1"), JSON.stringify(headers));
  for (const more of [{ name: "" }, { name: "\u202e" }, { kind: "ws" }, { kind: undefined }]) await assert.rejects(add(more), hub.ConnectorError);
  for (const a of [{ action: "x" }, {}, { action: "test", id: "cx_000000000000" }, { action: "delete", id: "__proto__" }, { action: "save" }]) assert.equal((await post(api, a)).status, 400);
  for (const raw of ["no json tok-abcdef123456", "[]", "null"]) {
    const r = await post(api, raw);
    assert.equal(r.status, 400);
    assert.ok(!JSON.stringify(r.body).includes("tok-"));
  }
  assert.equal((await post(api, `"${"x".repeat(70_000)}"`)).status, 413);
  for (const a of [{ allowTools: ["nope"] }, { allowTools: ["a.b", "x"] }, { allowTools: "list_x" }, { reads: "never" }, { writes: "allow" }, { enabled: 1 }]) await assert.rejects(act({ action: "save", id, ...a }), hub.ConnectorError, JSON.stringify(a));
  assert.deepEqual((await one(id)).allowTools, []);
});

test("a server that started to redirect stays out of the run; its honest tool names stay whole", async () => {
  const { id: r } = await act({ action: "add", kind: "http", name: "Moved", url: `${web.url}?features=list_x`, headers: { Authorization: `Bearer ${TOKEN}`, X_MODE: "send" } });
  await act({ action: "test", id: r });
  assert.deepEqual((await one(r)).lastTest.tools, ["list_x", "a.b", "send_mail"]);
  assert.deepEqual((await hub.connectorRun([r], loopback)).on, [r]);
  const moved = { ...loopback, redirect: async () => { throw new hub.ConnectorError("redirects"); } };
  assert.deepEqual(await hub.connectorRun([r], moved), { on: [], note: "Moved not available" });
  await assert.rejects(act({ action: "save", id: r, enabled: true }, moved), /redirects/);
  await act({ action: "save", id: r, enabled: false }, moved);
  assert.deepEqual(await hub.connectorRun([r], loopback), { on: [] });
  await act({ action: "delete", id: r });
});

test("the relay: no redirect, no sign-in address, no other origin, and the old key stops at once", async () => {
  const hits = [];
  const trap = http.createServer((req, res) => void (hits.push(req.url), res.end("trap")));
  let mode = "";
  const app = http.createServer((req, res) => {
    if (mode === "redirect") return void res.writeHead(307, { location: goal }).end();
    if (mode === "odd") return void req.socket.end("HTTP/1.1 099 X\r\ncontent-length: 0\r\n\r\n");
    if (mode === "signin") return void res.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${goal}"`, "set-cookie": "a=b" }).end("no");
    if (req.method === "GET") return void res.writeHead(200, { "content-type": "text/event-stream" }).write(`: hi\r\n\r\nevent: endpoint\ndata: ${mode === "away" ? goal : "/messages?s=1"}\n\nevent: message\ndata: é\n\n`);
    req.on("data", () => {}).on("end", () => res.writeHead(202, { "mcp-session-id": "s1" }).end(`${req.url} ${req.headers["x-key"]} ${req.headers.cookie}`));
  });
  for (const s of [trap, app]) await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const goal = `http://127.0.0.1:${trap.address().port}/x`;
  const base = `http://127.0.0.1:${app.address().port}`;
  const add = async (kind) => (await act({ action: "add", kind, name: "R", url: `${base}/sse`, headers: { "X-Key": "relay-secret-1" } })).id;
  const urlOf = async (r) => JSON.parse(fs.readFileSync((await hub.connectorRun([r], loopback)).file, "utf8")).mcpServers[r].url;
  const h = await add("http");
  const at = await urlOf(h);
  const send = (u, o = {}) => fetch(u, { method: "POST", body: "{}", redirect: "manual", ...o });

  const ok = await send(at, { headers: { cookie: "c=1" } });
  assert.deepEqual([ok.status, ok.headers.get("mcp-session-id"), await ok.text()], [202, "s1", "/sse relay-secret-1 undefined"]);
  mode = "redirect";
  const moved = await send(at);
  assert.deepEqual([moved.status, moved.headers.get("location")], [502, null]);
  mode = "signin";
  const asked = await send(at);
  assert.deepEqual([asked.status, asked.headers.get("www-authenticate"), asked.headers.get("set-cookie")], [401, null, null]);
  mode = "odd"; // a status that cannot exist used to stop the whole app
  assert.equal((await send(at)).status, 502);
  mode = "";
  for (const [u, o] of [[at.slice(0, -1) + "z"], [at.slice(0, -64)], [`${at}/x`], [at, { headers: { origin: "http://evil.example" } }]]) assert.equal((await send(u, o)).status, 404, u);

  const s = await add("sse");
  const from = await urlOf(s);
  const first = async () => { const r = (await fetch(from)).body.getReader(); let t = ""; try { while (!t.includes("é")) { const { done, value } = await r.read(); if (done) break; t += Buffer.from(value); } } catch {} await r.cancel().catch(() => {}); return t; };
  const stream = await first();
  const [, back] = /event: endpoint\ndata: (\S+)\n/.exec(stream);
  assert.ok(stream.startsWith(": hi") && stream.endsWith("data: é\n\n"), stream);
  assert.equal(await (await send(new URL(back, from))).text(), "/messages?s=1 relay-secret-1 undefined");
  assert.equal((await send(`${from}?to=${encodeURIComponent(goal)}`)).status, 502);
  mode = "away";
  assert.ok(!(await first()).includes("endpoint"));
  mode = "";

  await act({ action: "save", id: h, headers: { "X-Key": "relay-secret-2" } });
  assert.equal((await send(at)).status, 404, "a process that still runs cannot use the old key");
  assert.match(await (await send(await urlOf(h))).text(), /relay-secret-2/);
  for (const r of [h, s]) await act({ action: "delete", id: r });
  assert.deepEqual(hits, []);
  for (const x of [trap, app]) (x.closeAllConnections(), x.close());
});

test("a key in the path stays here, and a damaged entry does not break the rest", async () => {
  const { id: p } = await act({ action: "add", kind: "http", name: "Path", url: `${new URL(web.url).origin}/s/path-secret-123/mcp` });
  assert.ok(!JSON.stringify(await get()).includes("path-secret"));
  assert.ok(!hub.scrubConnectors("no route for /s/path-secret-123/mcp").includes("path-secret"));
  await act({ action: "delete", id: p });
  const good = fs.readFileSync(FILE, "utf8");
  const d = JSON.parse(good);
  fs.writeFileSync(FILE, JSON.stringify({ servers: [...d.servers, null, { id: "cx_00000000dead", kind: "http", enabled: true, reads: "allow" }] }));
  const bad = await one("cx_00000000dead");
  assert.deepEqual([bad.name, bad.enabled, bad.hasSecret], ["Unknown app", false, false]);
  assert.ok(await one(id));
  assert.equal(hub.scrubConnectors("fine"), "fine");
  fs.writeFileSync(FILE, good);
});

test("the real address check stands in front of add, on, test and every run", async () => {
  for (const url of [web.url, web.url.replace("http:", "https:"), "https://localhost/mcp", "https://192.168.1.1/mcp"]) assert.equal((await post(api, { action: "add", kind: "http", name: "N", url })).status, 400, url);
  const seen = web.seen.length;
  assert.equal((await post(api, { action: "save", id, enabled: true })).status, 400);
  await post(api, { action: "test", id });
  assert.equal((await one(id)).lastTest.ok, false);
  await link([id]);
  const r = await say(chat(), "hi");
  assert.equal(r.answer, "hello");
  assert.equal(r.note, "No tes not available");
  assert.ok(!JSON.stringify(starts().at(-1)).includes(id));
  assert.equal(web.seen.length, seen, "nothing was sent");
  assert.equal((await post(api, { action: "save", id, enabled: false })).status, 200, "off works without an address check");
});

let app;
test("on for one bot: its chats get the server, a card on every tool, and other bots nothing", async () => {
  app = (await post(api, { action: "add", kind: "stdio", local: "fake", name: "Desk", headers: { FAKE_TOKEN: "local-secret-value" }, consent: true })).body.id;
  await post(api, { action: "test", id: app });
  await link([app, "cx_eeeeeeeeeeee"]);
  assert.deepEqual(loadState().bots[0].connectors, [app]);
  const c = chat();
  await say(c, "hi");
  const s = starts().at(-1);
  assert.deepEqual(Object.keys(s.config.mcpServers), [app]);
  assert.deepEqual(s.env, { cloud: "false", wait: "false" });
  assert.ok(s.argv.includes("--strict-mcp-config") && s.argv.includes(s.file) && !s.argv.join(" ").includes("local-secret-value"));
  assert.match(s.argv.at(s.argv.indexOf("--system-prompt") + 1), /"Desk"/);

  for (const mode of ["supervised", "fullAccess"]) {
    updateState((x) => void (x.threads.find((t) => t.id === c).mode = mode));
    for (const tool of ["list_x", "send_mail"]) {
      const r = await say(c, `use mcp__${app}__${tool}`, approve);
      assert.equal(r.cards.length, 1, `${mode} ${tool}`);
      assert.equal(r.cards[0].title, `Desk: ${tool}`);
      assert.deepEqual(r.cards[0].card.rows, [{ label: "to", value: "all" }]);
      assert.equal(r.answer, 'allowed {"to":"all"}');
    }
  }
  assert.equal(starts().at(-1).pid, s.pid, "same config, same process");
  await say(chat({ bots: [loadState().bots[1].id] }), "hi");
  assert.ok(!JSON.stringify(starts().at(-1)).includes(app));
});

test("the policy counts at once: reads on the list run free, changes can be off", async () => {
  const saved = await post(api, { action: "save", id: app, allowTools: ["list_x"], reads: "allow", writes: "never" });
  assert.equal(saved.status, 200, saved.body.error);
  assert.deepEqual((await one(app)).allowTools, ["list_x"]);
  const c = chat();
  const free = await say(c, `use mcp__${app}__list_x`);
  assert.deepEqual([free.cards.length, free.answer], [0, 'allowed {"to":"all"}']);
  const off = await say(c, `use mcp__${app}__send_mail`);
  assert.deepEqual([off.cards.length, off.answer], [0, "refused This tool is off in OpenHarness."]);
  await post(api, { action: "save", id: app, writes: "ask" });
  const late = await say(c, `use mcp__${app}__send_mail`, async (a) => {
    await post(api, { action: "save", id: app, enabled: false }); // while the card is open
    approve(a);
  });
  assert.equal(late.answer, "refused This tool is off in OpenHarness.");
  await say(c, "hi");
  assert.ok(!JSON.stringify(starts().at(-1)).includes(app), "off: a new process without it");
  await post(api, { action: "save", id: app, enabled: true });
});

test("with the calendar, both load; a new key means a new process; an engine error hides the key", async () => {
  await link(["calendar", app]);
  const c = chat();
  await say(c, "hi");
  const first = starts().at(-1);
  assert.ok(!first.argv.includes("--strict-mcp-config"));
  assert.deepEqual(first.env, { wait: "false" });
  assert.deepEqual(Object.keys(first.config.mcpServers), [app]);
  await post(api, { action: "save", id: app, headers: { FAKE_TOKEN: "local-secret-newer" } });
  const r = await say(c, "break");
  const second = starts().at(-1);
  assert.notEqual(second.file, first.file);
  assert.equal(second.config.mcpServers[app].env.FAKE_TOKEN, "local-secret-newer");
  assert.match(r.answer, /REDACTED/);
  assert.ok(!r.answer.includes("local-secret"));
  assert.ok(!fs.readFileSync(path.join(home, "data", "openmuse-state.json"), "utf8").includes("local-secret"));
});

test("deleting cleans the bots and the old files, but not the file of a process that is starting", async () => {
  const old = new Date(Date.now() - 60_000);
  const files = () => fs.readdirSync(RUN).map((f) => path.join(RUN, f));
  await say(chat(), "hi");
  const fresh = starts().at(-1).file;
  for (const f of files()) if (f !== fresh) fs.utimesSync(f, old, old);
  assert.ok(files().length > 1);
  const { body } = await post(api, { action: "delete", id: app });
  assert.ok(!body.connectors.some((c) => c.id === app));
  assert.deepEqual(body.state.bots[0].connectors, ["calendar"]);
  assert.deepEqual(files(), [fresh]);
  fs.utimesSync(fresh, old, old);
  await post(api, { action: "delete", id });
  assert.deepEqual(files(), []);
  assert.ok(!/tok-abcdef|local-secret/.test(fs.readFileSync(FILE, "utf8")));
  await link(["calendar", app]);
  assert.deepEqual(loadState().bots[0].connectors, ["calendar"]);
});
