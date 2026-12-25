// Several keys and logins per provider, with fake programs in a temporary HOME and made up keys.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const src = new URL("../src/", import.meta.url).pathname;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "next/server") return next("next/server.js", ctx);
    const base = spec.startsWith("@/") ? src + spec.slice(2) : spec.startsWith(".") && ctx.parentURL?.includes("/src/") ? new URL(spec, ctx.parentURL).pathname : null;
    const file = base && [base, `${base}.ts`, `${base}/index.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    return next(file ? pathToFileURL(file).href : spec, ctx);
  },
});

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-acc-")));
const log = path.join(home, "log.jsonl");
const bin = path.join(home, ".local/bin");
fs.mkdirSync(bin, { recursive: true });
const script = (name, body) =>
  fs.writeFileSync(
    path.join(bin, name),
    `#!${process.execPath}
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
const note = (o) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ program: ${JSON.stringify(name)}, ...o }) + "\\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
${body}`,
    { mode: 0o755 },
  );

script(
  "claude",
  `const dir = process.env.CLAUDE_CONFIG_DIR;
const email = dir && fs.existsSync(path.join(dir, "email")) ? fs.readFileSync(path.join(dir, "email"), "utf8") : dir ? "other@example.test" : "main@example.test";
if (args[0] === "auth") {
  note({ auth: args[1], dir: dir ?? null });
  if (args[1] === "status") console.log(JSON.stringify({ loggedIn: !fs.existsSync(path.join(dir ?? process.env.HOME, "loggedout")), configDirectory: dir ?? path.join(process.env.HOME, ".claude"), email, orgId: "o" }));
  process.exit(0);
}
let first = null;
const done = (text, is_error = false) => out({ type: "result", subtype: is_error ? "error" : "success", session_id: dir ? "33333333-3333-3333-3333-333333333333" : "11111111-1111-1111-1111-111111111111", result: text, is_error });
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "control_request" && m.request.subtype === "initialize") first = line;
  if (m.type !== "user") return;
  const text = m.message.content;
  note({ prompt: text, args, first, dir: dir ?? null, token: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? null });
  const last = text.split("\\n").at(-1);
  if (!dir && last.includes("over-limit")) {
    out({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } });
    return done("You've hit your session limit · resets 3pm", true);
  }
  out({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: dir ? 0.42 : 0.11, resetsAt: null } } } });
  if (last.includes("hold")) return void setInterval(() => fs.existsSync(path.join(process.env.HOME, "go")) && (done("held"), process.exit(0)), 20);
  done("answer from " + (dir ? "work" : "main"));
});`,
);

const RECORD = `let stdin = "";
const env = process.env;
const record = () => note({ args, env, stdin, cwd: process.cwd() });`;
script(
  "codex",
  `${RECORD}
if (args[0] === "login") process.exit(env.CODEX_HOME && !fs.existsSync(path.join(env.CODEX_HOME, "ok")) ? 1 : 0);
if (args[0] === "logout") { note({ logout: env.CODEX_HOME ?? null }); process.exit(0); }
if (args[0] === "debug") { console.log(JSON.stringify({ models: [{ slug: "tiny-1", display_name: "Tiny", visibility: "list" }, { slug: "hidden", visibility: "hide" }] })); process.exit(0); }
process.stdin.on("data", (d) => (stdin += d)).on("end", () => {
  record();
  const wait = () => setInterval(() => {}, 1000);
  if (stdin.includes("RUN-A-TOOL")) { out({ type: "item.started", item: { type: "command_execution", command: "ls" } }); return wait(); }
  if (stdin.includes("HANG")) {
    const child = require("child_process").spawn("/bin/sleep", ["30"], { stdio: "inherit" });
    fs.writeFileSync(path.join(env.HOME, "grandchild"), String(child.pid));
    return wait();
  }
  if (stdin.includes("OLD-PROGRAM")) { process.stderr.write("error: unexpected argument '--disable' found\\n"); process.exit(2); }
  if (stdin.includes("NO-CREDIT")) { out({ type: "turn.failed", error: { message: "insufficient_quota for key sk-made-up-secret" } }); process.exit(1); }
  out({ type: "item.completed", item: { type: "agent_message", text: "codex says hi" } });
  out({ type: "turn.completed", usage: { input_tokens: 7, output_tokens: 2 } });
});`,
);
script(
  "opencode",
  `${RECORD}
if (args[0] === "auth") { console.log(env.XDG_DATA_HOME ? "No authenticated integrations" : "OpenAI  OpenAI  stored"); process.exit(0); }
if (args[0] === "models") { console.log("opencode/tiny"); process.exit(0); }
if (args[0] === "session") { note({ deleted: args[2] }); process.exit(0); }
process.stdin.on("data", (d) => (stdin += d)).on("end", () => {
  record();
  out({ type: "text", part: { type: "text", text: "opencode says hi" } });
  out({ type: "step_finish", part: { tokens: { input: 1, output: 1, cache: { read: 2, write: 0 } } } });
});`,
);

const realHome = process.env.HOME;
process.env.HOME = home;
process.env.OPENHARNESS_DATA = path.join(home, "data");
// None of these may reach a program.
Object.assign(process.env, { ANTHROPIC_API_KEY: "sk-made-up-anthropic", OPENAI_API_KEY: "sk-made-up-openai", CODEX_HOME: "/not/this/one", OPENCODE_CONFIG: "/not/this/one", CLAUDE_CODE_OAUTH_TOKEN: "made-up-token" });
delete process.env.CLAUDE_CONFIG_DIR;

const { createKeyStore, providerKeys } = await import("@/lib/provider-keys");
const { accountDir, checkLogin, cliStore, createCliStore } = await import("@/lib/cli-accounts");
const { runCliChat } = await import("@/lib/cli-chat");
const { getProvidersOverview, handleProviderAction, resolveAnswerer } = await import("@/lib/provider-service");
const { applyPersonal } = await import("@/lib/personal");
const { hardBlockReason, checkCommand } = await import("@/lib/guard");
const { GET, POST } = await import("@/app/api/chat/route");
const C = await import("@/lib/claude");
const { loadState, updateState } = await import("@/lib/store");

test.after(() => {
  C.stopAllWarm();
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

const notes = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const clearNotes = () => fs.rmSync(log, { force: true });
const temp = () => fs.mkdtempSync(path.join(home, "t-"));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (check) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(check(), "timed out");
};

// === keys ===

test("keys: an old file keeps working as 'main', and is only rewritten for the provider that changes", () => {
  const file = path.join(temp(), "keys.json");
  const old = { openrouter: { key: "sk-made-up-router-1111", local: false, savedAt: 5 }, openai: { key: "sk-made-up-openai-2222", savedAt: 6 }, ollama: { key: "", local: true, savedAt: 7 }, "from-later": { tokens: ["x"] }, odd: "text" };
  fs.writeFileSync(file, JSON.stringify(old), { mode: 0o600 });
  const store = createKeyStore(file);
  assert.deepEqual(store.get("openrouter"), { key: "sk-made-up-router-1111", local: false });
  assert.deepEqual(store.get("openrouter", "main"), store.get("openrouter"));
  assert.deepEqual(store.get("ollama"), { key: "", local: true });
  assert.deepEqual(store.info("openai"), { local: false, defaultAccount: "main", accounts: [{ id: "main", name: "Main", hint: "2222" }] });
  assert.equal(store.info("from-later"), null);
  assert.deepEqual(store.listHints().map((h) => h.id), ["openrouter", "openai", "ollama"]);
  assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify(old), "reading changes nothing");

  const second = store.add("openrouter", "sk-made-up-router-3333");
  const disk = () => JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(disk().openrouter.default, "main");
  assert.deepEqual(disk().openrouter.accounts.map((a) => [a.id, a.name, a.key]), [["main", "Main", "sk-made-up-router-1111"], [second, "Key 2", "sk-made-up-router-3333"]]);
  assert.deepEqual(disk().openai, old.openai, "another provider keeps its shape");
  assert.deepEqual(disk()["from-later"], old["from-later"]);
  assert.equal(disk().odd, "text");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  assert.throws(() => store.add("openrouter", "sk-made-up-router-4444", "main"), /already/);
  assert.throws(() => store.rename("openrouter", second, "x".repeat(41)), /1 to 40/);
  assert.throws(() => store.rename("openrouter", second, "a\nb"), /1 to 40/);
  store.rename("openrouter", second, "  Work  ");
  assert.equal(store.info("openrouter").accounts[1].name, "Work");
  assert.equal(store.get("openrouter", "nothere"), null, "a gone account is never another one");
  assert.throws(() => store.removeAccount("openrouter", "main"), /default/);
  store.setDefault("openrouter", second);
  assert.equal(store.get("openrouter").key, "sk-made-up-router-3333");
  assert.equal(store.listHints()[0].hint, "3333");
  store.removeAccount("openrouter", "main");
  assert.equal(store.get("openrouter", "main"), null);
  store.removeAccount("openrouter", second);
  assert.equal(store.info("openrouter"), null, "the last one takes the provider with it");
});

test("keys: two writers keep each other's change, unknown accounts survive, a broken file is set aside", () => {
  const dir = temp();
  const file = path.join(dir, "keys.json");
  const a = createKeyStore(file);
  const b = createKeyStore(file);
  a.set("openai", "sk-made-up-openai-1111");
  b.add("openai", "sk-made-up-openai-2222", "Two");
  a.add("openai", "sk-made-up-openai-3333", "Three");
  assert.deepEqual(b.info("openai").accounts.map((x) => x.name), ["Main", "Two", "Three"]);

  const disk = JSON.parse(fs.readFileSync(file, "utf8"));
  disk.openai.accounts.push({ id: "NEW SHAPE", secret: 1 });
  disk.openai.extra = true;
  fs.writeFileSync(file, JSON.stringify(disk));
  a.rename("openai", "main", "First");
  const after = JSON.parse(fs.readFileSync(file, "utf8")).openai;
  assert.equal(after.extra, true);
  assert.ok(after.accounts.some((x) => x.id === "NEW SHAPE"));
  assert.equal(a.info("openai").accounts.length, 3, "and it is not usable");

  fs.writeFileSync(file, "{ broken");
  const quiet = console.error;
  console.error = () => {};
  assert.equal(a.get("openai"), null);
  console.error = quiet;
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith("keys.json.corrupt-")), "kept, not overwritten");
});

// === logins ===

test("logins: own folder per login, the path stays on rename, only that folder goes, main is never touched", () => {
  const dir = temp();
  const root = path.join(dir, "accounts");
  const store = createCliStore(path.join(dir, "cli-accounts.json"), root);
  assert.deepEqual(store.info("claude").accounts, [{ id: "main", name: "This Mac", ready: true }]);
  assert.equal(store.info("codex-cli"), null);

  const work = store.add("claude", "Work");
  const folder = accountDir("claude", work, root);
  assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, "cli-accounts.json")).mode & 0o777, 0o600);
  assert.equal(store.get("claude", work).ready, false);
  assert.throws(() => store.setDefault("claude", work), /Check this login first/);
  assert.equal(store.info("claude").defaultAccount, "main", "an unchecked login never takes over");
  store.rename("claude", work, "Office");
  assert.ok(fs.existsSync(folder));
  store.markReady("claude", work);
  store.setDefault("claude", work);
  assert.equal(store.get("claude").name, "Office");
  assert.throws(() => store.remove("claude", work), /default/);
  assert.throws(() => store.remove("claude", "main"), /cannot be removed/);
  const other = store.add("claude", "Other");
  store.setDefault("claude", "main");
  store.remove("claude", work);
  assert.ok(!fs.existsSync(folder));
  assert.ok(fs.existsSync(accountDir("claude", other, root)));

  // A folder that was swapped for a link to somewhere else is left alone.
  const outside = path.join(dir, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep"), "x");
  fs.rmSync(accountDir("claude", other, root), { recursive: true });
  fs.symlinkSync(outside, accountDir("claude", other, root));
  store.remove("claude", other);
  assert.ok(fs.existsSync(path.join(outside, "keep")));

  // The login of this Mac: connected and disconnected in the app only.
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  store.connect("codex-cli");
  assert.equal(store.get("codex-cli").id, "main");
  store.remove("codex-cli", "main");
  assert.equal(store.info("codex-cli"), null);
  assert.ok(fs.existsSync(path.join(home, ".codex")));
});

test("guard: the folders of the logins are as private as the keys", () => {
  const data = path.join(home, "data");
  fs.mkdirSync(path.join(data, "accounts/codex/abc"), { recursive: true });
  fs.writeFileSync(path.join(data, "accounts/codex/abc/auth.json"), "{}");
  for (const file of [path.join(data, "accounts/codex/abc/auth.json"), path.join(data, "accounts"), "/x/openharness/data/accounts/claude/1/.claude.json", "/x/data/accounts/opencode/1/data/opencode/opencode.db"]) {
    assert.equal(hardBlockReason("Read", { file_path: file }, home), "CLI logins", file);
  }
  assert.ok(checkCommand("cat data/accounts/codex/abc/auth.json", home));
  assert.ok(checkCommand("cat data/acc*/codex/abc/auth.json", home));
  assert.ok(checkCommand("tar c data", home));
  assert.equal(hardBlockReason("Read", { file_path: "/p/site/data/accounts/list.ts" }, home), null);
  // What Claude itself saves in the folder of an added login, it may read back.
  assert.equal(hardBlockReason("Read", { file_path: path.join(data, "accounts/claude/1/projects/x/tool-results/a.txt") }, home), null);
  assert.equal(hardBlockReason("Read", { file_path: "/p/site/src/accounts/codex.ts" }, home), null);
});

test("claude login check: its own folder, still a different account, and the login of this Mac still works", async () => {
  const dir = temp();
  const store = createCliStore(path.join(dir, "c.json"), path.join(dir, "accounts"));
  const id = store.add("claude", "Work", { hadMain: true });
  const own = accountDir("claude", id, store.root);
  const world = { main: { loggedIn: true, identity: "a@x o", who: "a@x" }, [id]: { loggedIn: true, identity: "b@x o", who: "b@x", configDirectory: own } };
  const check = () => checkLogin("claude", id, { store, claudeStatus: async (a) => world[a] });
  assert.deepEqual(await check(), { ok: true, who: "b@x" });
  world[id].configDirectory = path.join(home, ".claude");
  assert.match((await check()).error, /another folder/);
  world[id].configDirectory = own;
  world[id].identity = "a@x o";
  assert.equal((await check()).error, "This is the same account as This Mac.");
  world[id].identity = "b@x o";
  world.main.loggedIn = false;
  assert.match((await check()).error, /stopped working/);
  world.main.loggedIn = true;
  world[id].loggedIn = false;
  assert.equal((await check()).ok, false);
});

test("who answers: gone and unchecked fail, so does a removed provider", () => {
  const dir = temp();
  const keys = createKeyStore(path.join(dir, "keys.json"));
  const cli = createCliStore(path.join(dir, "c.json"), path.join(dir, "accounts"));
  const who = (model, account) => resolveAnswerer({ model, effort: "auto", ...(account && { account }) }, { keys, cli });
  assert.deepEqual(who("auto").account, { id: "main", name: "This Mac" });
  assert.equal(who("api:openrouter/x").fail.code, "gone", "removed: never Claude in silence");
  assert.equal(who("api:codex-cli/tiny-1").fail.code, "gone");
  keys.set("openrouter", "sk-made-up-router-1111");
  assert.equal(who("api:openrouter/x").kind, "api");
  assert.deepEqual(who("api:openrouter/x", "deadbeef").fail, { code: "gone", provider: "openrouter", providerName: "OpenRouter", account: "deadbeef", accountName: "" });
  assert.equal(who("auto", "deadbeef").fail.code, "gone");
  assert.equal(who("claude-sonnet-5-6", "deadbeef").fail.provider, "claude");
  const id = cli.add("codex-cli", "Work");
  assert.equal(who("api:codex-cli/tiny-1").fail.code, "gone", "never checked: not usable");
  cli.markReady("codex-cli", id);
  assert.equal(who("api:codex-cli/tiny-1").account.name, "Work");
});

test("a chat's pick keeps the login until another model is picked", () => {
  const data = { threads: [{ id: "c", kind: "side", bots: ["b"], messages: [] }], bots: [{ id: "b", connectors: [] }], projects: [] };
  const save = (pick) => {
    applyPersonal(data, { action: "chat.save", id: "c", pick }, { now: 1, id: "x" });
    return data.threads[0].pick;
  };
  assert.deepEqual(save({ model: "api:openrouter/x", account: "abc123" }), { model: "api:openrouter/x", effort: "auto", account: "abc123" });
  assert.deepEqual(save({ effort: "high" }), { model: "api:openrouter/x", effort: "high", account: "abc123" });
  assert.deepEqual(save({ model: "api:openai/y" }), { model: "api:openai/y", effort: "high" });
  assert.deepEqual(save({ model: "auto", account: "../etc" }), { model: "auto", effort: "high" });
  applyPersonal(data, { action: "bot.save", id: "b", pick: { model: "auto", account: "abc123" } }, { now: 1, id: "x" });
  assert.equal(data.bots[0].pick.account, "abc123");
});

test("settings actions: add a login, check it, choose it, remove it with the program's own logout", async () => {
  const dir = temp();
  const cli = createCliStore(path.join(dir, "c.json"), path.join(dir, "accounts"));
  const statusCache = new Map();
  const claudeStatus = async (a) => ({ loggedIn: true, identity: a, who: `${a}@x`, configDirectory: a === "main" ? null : accountDir("claude", a, cli.root) });
  const deps = { cli, keys: createKeyStore(path.join(dir, "keys.json")), statusCache, claudeStatus, listModels: undefined };
  const act = async (body) => (await handleProviderAction(body, deps)).body;

  const added = await act({ action: "add-login", id: "codex-cli", name: "Work" });
  const folder = accountDir("codex-cli", added.account, cli.root);
  assert.equal(added.command, `CODEX_HOME='${folder}' codex login -c 'cli_auth_credentials_store="file"'`);
  assert.match((await act({ action: "check-login", id: "codex-cli", account: added.account })).error, /not logged in/);
  assert.equal((await act({ action: "default", id: "codex-cli", account: added.account })).ok, false);
  fs.writeFileSync(path.join(folder, "ok"), "");
  assert.deepEqual(await act({ action: "check-login", id: "codex-cli", account: added.account }), { ok: true });
  assert.deepEqual(await act({ action: "use", id: "codex-cli" }), { ok: true });
  assert.equal(cli.info("codex-cli").defaultAccount, added.account, "connecting another one moves no default");
  assert.equal((await act({ action: "rename", id: "codex-cli", account: "main", name: "work" })).ok, false);

  let overview = await getProvidersOverview(deps);
  const codex = overview.connected.find((c) => c.id === "codex-cli");
  assert.equal(codex.kind, "cli");
  assert.equal(codex.chatOnly, true);
  assert.deepEqual(codex.models, [{ id: "tiny-1", name: "Tiny" }]);
  assert.deepEqual(codex.accounts.map((a) => [a.name, a.ok, a.signIn]), [["Work", true, undefined], ["This Mac", true, undefined]]);
  assert.deepEqual(overview.found.find((f) => f.id === "codex").cli, { id: "codex-cli", state: "on" });
  assert.equal(overview.claude.kind, "cli");
  assert.equal(overview.claude.accounts[0].who, "main@x");
  assert.ok(!overview.connected.some((c) => c.id === "claude"));

  clearNotes();
  assert.equal((await act({ action: "remove", id: "codex-cli", account: added.account })).ok, false, "the default goes last");
  assert.deepEqual(await act({ action: "remove", id: "codex-cli" }), { ok: true });
  assert.deepEqual(notes().filter((n) => "logout" in n).map((n) => n.logout), [folder], "never a logout of this Mac");
  assert.equal(cli.info("codex-cli"), null);
  assert.ok(!fs.existsSync(folder));

  const oc = await act({ action: "add-login", id: "opencode-cli", name: "Work" });
  assert.match(oc.command, /^XDG_DATA_HOME='.*\/data' XDG_STATE_HOME='.*\/state' opencode auth login$/);
  assert.equal((await act({ action: "check-login", id: "opencode-cli", account: oc.account })).ok, false);
  assert.equal((await act({ action: "remove", id: "claude" })).ok, false);
  assert.equal((await act({ action: "remove", id: "claude", account: "main" })).ok, false);
  const cl = await act({ action: "add-login", id: "claude", name: "Work" });
  assert.equal(cl.command, `CLAUDE_CONFIG_DIR='${accountDir("claude", cl.account, cli.root)}' claude auth login`);
  assert.deepEqual(await act({ action: "check-login", id: "claude", account: cl.account }), { ok: true, who: `${cl.account}@x` });
  assert.ok(!fs.readFileSync(path.join(dir, "c.json"), "utf8").includes("@x"), "who it is, is never stored");
});

test("removing a Claude login logs out only a login that is proven to be its own", async () => {
  const dir = temp();
  const cli = createCliStore(path.join(dir, "c.json"), path.join(dir, "accounts"));
  let folder = path.join(home, ".claude"); // claude answers for the folder of this Mac
  const stopped = [];
  const deps = { cli, claudeStatus: async () => ({ loggedIn: true, identity: "x", configDirectory: folder }), onRemoved: (_, a) => stopped.push(a) };
  const remove = async (account) => (await handleProviderAction({ action: "remove", id: "claude", account }, deps)).body;
  const logouts = () => notes().filter((n) => n.auth === "logout").map((n) => n.dir);
  clearNotes();
  const shared = cli.add("claude", "Shared");
  assert.deepEqual(await remove(shared), { ok: true });
  assert.deepEqual(logouts(), []);
  assert.ok(!fs.existsSync(accountDir("claude", shared, cli.root)));
  const own = cli.add("claude", "Own");
  folder = accountDir("claude", own, cli.root);
  assert.deepEqual(await remove(own), { ok: true });
  assert.deepEqual(logouts(), [folder]);
  assert.deepEqual(stopped, [shared, own]);
});

// === chat through a program ===

const talk = (o) =>
  runCliChat({ account: "main", model: o.cli === "opencode-cli" ? "opencode/tiny" : "tiny-1", messages: [{ role: "system", content: "SYSTEM-TEXT" }, { role: "user", content: o.message ?? "SECRET-MESSAGE" }], signal: new AbortController().signal, onDelta: () => {}, ...o });

test("a program gets only what it needs: nothing of our environment, nothing in argv, its own login", async () => {
  for (const cli of ["codex-cli", "opencode-cli"]) {
    clearNotes();
    const answer = await talk({ cli });
    assert.equal(answer.text, cli === "codex-cli" ? "codex says hi" : "opencode says hi");
    assert.deepEqual(answer.usage, cli === "codex-cli" ? { in: 7, out: 2 } : { in: 3, out: 1 });
    const [run] = notes().filter((n) => n.stdin);
    assert.ok(run.stdin.includes("SECRET-MESSAGE"));
    assert.ok(!run.args.join(" ").match(/SECRET-MESSAGE|SYSTEM-TEXT/));
    const allowed = ["HOME", "PATH", "USER", "LOGNAME", "LANG", "TMPDIR", "OPENCODE_DISABLE_CLAUDE_CODE", "OPENCODE_CONFIG_DIR", "OPENCODE_CONFIG_CONTENT", "XDG_CONFIG_HOME"];
    assert.deepEqual(Object.keys(run.env).filter((k) => !allowed.includes(k) && k !== "__CF_USER_TEXT_ENCODING"), []);
    assert.notEqual(run.cwd, process.cwd());
    assert.ok(!fs.existsSync(run.cwd), "the folder of the run is gone");
    if (cli === "opencode-cli") assert.equal(notes().find((n) => n.deleted).deleted, run.args[run.args.indexOf("--session") + 1]);
  }
  clearNotes();
  const root = path.join(home, "data/accounts");
  await talk({ cli: "codex-cli", account: "abc123", accountsRoot: root });
  const [run] = notes().filter((n) => n.stdin);
  assert.equal(run.env.CODEX_HOME, path.join(root, "codex/abc123"));
  assert.ok(run.args.includes('cli_auth_credentials_store="file"'));
  clearNotes();
  await talk({ cli: "opencode-cli", account: "abc123", accountsRoot: root });
  assert.equal(notes().find((n) => n.stdin).env.XDG_DATA_HOME, path.join(root, "opencode/abc123/data"));
});

test("a tool, an old version and a failure stop with a code, never with the program's own words", async () => {
  await assert.rejects(talk({ cli: "codex-cli", message: "RUN-A-TOOL" }), /tried to run a tool/);
  clearNotes();
  await assert.rejects(talk({ cli: "codex-cli", message: "OLD-PROGRAM" }), (e) => e.code === "version" && e.message === "This version of Codex is not supported.");
  assert.equal(notes().filter((n) => n.stdin).length, 1, "not tried again with fewer flags");
  await assert.rejects(talk({ cli: "codex-cli", message: "NO-CREDIT" }), (e) => e.code === "credit" && !e.message.includes("sk-made-up"));
});

test("stop, a timeout and the app closing end the program and everything it started", async () => {
  const pidFile = path.join(home, "grandchild");
  const grandchild = async () => {
    await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8"));
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    fs.rmSync(pidFile);
    return pid;
  };
  const stop = new AbortController();
  const run = talk({ cli: "codex-cli", message: "HANG", signal: stop.signal });
  let pid = await grandchild();
  stop.abort();
  assert.equal((await run).stopped, true);
  await until(() => !alive(pid));

  const late = talk({ cli: "codex-cli", message: "HANG", timeoutMs: 1500 });
  const failed = assert.rejects(late, (e) => e.code === "unreachable" && /in time/.test(e.message));
  pid = await grandchild();
  await failed;
  await until(() => !alive(pid));

  const app = spawn(process.execPath, ["--input-type=module", "-e", `
    const { runCliChat } = await import(${JSON.stringify(pathToFileURL(src + "lib/cli-chat.ts").href)});
    const fs = await import("node:fs");
    void runCliChat({ cli: "codex-cli", account: "main", model: "tiny-1", messages: [{ role: "user", content: "HANG" }], signal: new AbortController().signal, onDelta() {} });
    setInterval(() => fs.existsSync(${JSON.stringify(pidFile)}) && process.exit(0), 20);
  `], { env: { ...process.env }, stdio: "ignore" });
  await new Promise((r) => app.on("close", r));
  pid = await grandchild();
  await until(() => !alive(pid));
});

// === the chat route ===

const bot = loadState().bots[0].id;
const chat = (id, more = {}) => updateState((s) => void s.threads.push({ id, title: id, kind: "side", bots: [bot], updatedAt: "x", messages: [], ...more }));
const call = (body) => POST(new Request("http://127.0.0.1:3000/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const follow = async (messageId) => (await (await GET(new Request(`http://127.0.0.1:3000/api/chat?message=${messageId}`))).text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const send = async (body) => {
  const res = await call(body);
  assert.equal(res.status, 200, await res.clone().text());
  return follow((await res.json()).messageId);
};
const thread = (id) => loadState().threads.find((t) => t.id === id);
const answer = (id) => thread(id).messages.at(-1);
const setPick = (id, pick) => updateState((s) => void (s.threads.find((t) => t.id === id).pick = { effort: "auto", ...pick }));
const runs = () => notes().filter((n) => n.program === "claude" && n.prompt);
let work;

test("claude accounts: the same command and guard, another config folder, a session per login, limits per login", async () => {
  work = cliStore.add("claude", "Work");
  cliStore.markReady("claude", work);
  chat("acc");
  clearNotes();
  await send({ threadId: "acc", content: "one" });
  assert.deepEqual(answer("acc").route.account, { id: "main", name: "This Mac" });
  setPick("acc", { model: "auto", account: work });
  const events = await send({ threadId: "acc", content: "two" });
  assert.equal(answer("acc").content, "answer from work");
  assert.deepEqual(answer("acc").route.account, { id: work, name: "Work" });
  assert.equal(events.find((e) => e.type === "limits").account, work);
  assert.equal(thread("acc").claudeAccount, work);
  assert.equal(loadState().limits.fiveHour.utilization, 0.11);
  assert.equal(loadState().accountLimits[work].fiveHour.utilization, 0.42);

  const [a, b] = runs();
  assert.equal(a.dir, null);
  assert.equal(b.dir, accountDir("claude", work));
  assert.equal(a.token, "made-up-token");
  assert.equal(b.token, null, "a token of ours never answers for another login");
  assert.ok(!b.args.includes("--resume"), "the session of this Mac is not resumed elsewhere");
  assert.match(b.prompt, /Eerder in dit gesprek:[\s\S]*one[\s\S]*two/);
  assert.equal(a.first, b.first, "the guard hook is the same");
  assert.ok(a.first.includes("kompas_guard"));
  const flags = (args) => args.filter((x, i) => x !== "--resume" && args[i - 1] !== "--resume" && args[i - 1] !== "--append-system-prompt");
  assert.deepEqual(flags(b.args), flags(a.args));
});

test("a process warmed for another login still gets the chat", async () => {
  C.stopAllWarm();
  chat("warm");
  await send({ threadId: "warm", content: "remember the elm" });
  C.stopAllWarm();
  setPick("warm", { model: "auto", account: work });
  clearNotes();
  await call({ threadId: "warm", warm: true }); // what the page does after a pick
  await until(() => C.warmCount() === 1);
  await send({ threadId: "warm", content: "and now" });
  assert.match(runs()[0].prompt, /Eerder in dit gesprek:[\s\S]*remember the elm[\s\S]*and now/);
});

test("a limit becomes a failed answer, nothing switches by itself, and retry answers the same question", async () => {
  C.stopAllWarm();
  chat("lim");
  await send({ threadId: "lim", content: "fine" });
  const session = thread("lim").claudeSessionId;
  clearNotes();
  await send({ threadId: "lim", content: "over-limit please" });
  const failed = answer("lim");
  assert.deepEqual(failed.fail, { code: "limit", provider: "claude", providerName: "Claude", account: "main", accountName: "This Mac" });
  assert.equal(failed.content, "The usage limit of this Claude login is reached.");
  assert.equal(thread("lim").claudeSessionId, session);
  assert.ok(runs().every((r) => r.dir === null), "no other login was tried");

  assert.equal((await call({ threadId: "lim", retry: "nothing" })).status, 404);
  setPick("lim", { model: "auto", account: work });
  clearNotes();
  await send({ threadId: "lim", retry: failed.id });
  assert.deepEqual(thread("lim").messages.map((m) => m.content), ["fine", "answer from main", "over-limit please", "answer from work"]);
  assert.ok(!runs()[0].prompt.includes("usage limit"), "the failure is not shown to the model");
});

test("a removed login fails as gone, and a stopped retry keeps question and failure", async () => {
  chat("gone", { pick: { model: "auto", effort: "auto", account: "deadbeef" } });
  clearNotes();
  await send({ threadId: "gone", content: "hello" });
  assert.equal(answer("gone").fail.code, "gone");
  assert.equal(runs().length, 0, "not Claude of this Mac in its place");

  chat("busy");
  setPick("gone", { model: "auto" });
  const holding = send({ threadId: "busy", content: "hold" });
  await until(() => runs().some((r) => r.prompt.includes("hold")));
  const failed = answer("gone");
  const res = await call({ threadId: "gone", retry: failed.id });
  const { messageId } = await res.json();
  assert.equal(thread("gone").messages.length, 1);
  await call({ stop: true, threadId: "gone", messageId, drop: true });
  const events = await follow(messageId);
  assert.equal(events.at(-1).type, "dropped");
  assert.deepEqual(thread("gone").messages.map((m) => m.id), [messageId, failed.id]);
  fs.writeFileSync(path.join(home, "go"), "");
  await holding;
});

test("a CLI chat names its login; the privacy gate and a private OpenCode chat still win", async () => {
  cliStore.connect("codex-cli");
  cliStore.connect("opencode-cli");
  C.stopAllWarm();
  chat("cx", { bots: [], pick: { model: "api:codex-cli/tiny-1", effort: "auto" } });
  clearNotes();
  await send({ threadId: "cx", content: "what is a tree" });
  assert.equal(answer("cx").content, "codex says hi");
  assert.deepEqual(answer("cx").route.account, { id: "main", name: "This Mac" });
  assert.equal(answer("cx").route.free, true);
  await send({ threadId: "cx", content: "what is a leaf" });
  assert.match(notes().filter((n) => n.stdin).at(-1).stdin, /what is a tree[\s\S]*codex says hi[\s\S]*what is a leaf/);

  chat("proj", { bots: [], projectId: "p1", pick: { model: "api:codex-cli/tiny-1", effort: "auto" } });
  clearNotes();
  await send({ threadId: "proj", content: "what is a tree" });
  assert.match(answer("proj").route.note, /kept on Claude, not sent to Codex/);
  assert.equal(notes().filter((n) => n.stdin).length, 0);

  chat("private", { bots: [], incognito: true, pick: { model: "api:opencode-cli/opencode/tiny", effort: "auto" } });
  clearNotes();
  await send({ threadId: "private", content: "what is a tree" });
  assert.match(answer("private").content, /not used in a private chat/);
  assert.equal(notes().filter((n) => n.stdin).length, 0);
});

test("an API key that is refused or gone is a saved failure", async () => {
  providerKeys.set("openrouter", "sk-made-up-router-1111");
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"error":{"message":"bad key sk-made-up-router-1111"}}', { status: 401 });
  try {
    chat("api", { bots: [], pick: { model: "api:openrouter/some/model", effort: "auto" } });
    await send({ threadId: "api", content: "what is a tree" });
    assert.deepEqual(answer("api").fail, { code: "auth", provider: "openrouter", providerName: "OpenRouter", account: "main", accountName: "Main" });
    assert.equal(answer("api").content, "OpenRouter: This key is not valid.");
    setPick("api", { model: "api:openrouter/some/model", account: "deadbeef" });
    await send({ threadId: "api", content: "and a leaf" });
    assert.equal(answer("api").fail.code, "gone");
  } finally {
    globalThis.fetch = real;
  }
});
