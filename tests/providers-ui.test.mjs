import { test } from "node:test";
import assert from "node:assert/strict";
import { accountsOf, canUse, choosePick, heirs, pickProvider, popular, switchTo } from "../src/components/personal/picker.ts";

const acc = (id, more = {}) => ({ id, name: id, hint: "", ok: true, usage: { kind: "none" }, ...more });
const conn = { defaultAccount: "main", accounts: [acc("main"), acc("work", { ok: null }), acc("broken", { ok: false }), acc("new", { ok: null, signIn: "codex login" })] };

test("a key or login stays with its own provider", () => {
  const pick = { model: "api:openrouter/a", effort: "high", account: "work" };
  assert.deepEqual(choosePick(pick, "api:openrouter/b"), { ...pick, model: "api:openrouter/b" });
  assert.deepEqual(choosePick(pick, "api:deepseek/a"), { model: "api:deepseek/a", effort: "high" });
  assert.deepEqual(choosePick(pick, "auto"), { model: "auto", effort: "auto" });
  assert.deepEqual(choosePick({ model: "claude-opus-5-6", effort: "low", account: "work" }, "auto"), { model: "auto", effort: "auto", account: "work" }); // Auto is Claude too
  assert.deepEqual([pickProvider("auto"), pickProvider("free:x"), pickProvider("api:codex-cli/gpt")], ["claude", "free", "codex-cli"]);
});

test("only what works can be chosen, and an account that is gone is not replaced", () => {
  assert.deepEqual(conn.accounts.filter(canUse).map((a) => a.id), ["main", "work"]);
  assert.equal(accountsOf({ model: "auto", effort: "auto" }, conn).now.id, "main");
  assert.deepEqual(accountsOf({ model: "auto", effort: "auto", account: "broken" }, conn).list.map((a) => a.id), ["main", "work", "broken"]); // the chosen one stays in view
  assert.equal(accountsOf({ model: "auto", effort: "auto", account: "gone" }, conn).now, null);
  assert.equal(accountsOf({ model: "auto", effort: "auto" }, { ...conn, accounts: conn.accounts.slice(0, 1) }).several, false);
});

test("after a failure only other working accounts of the same provider are offered", () => {
  const fail = { provider: "openrouter", account: "main" };
  assert.deepEqual(switchTo({ model: "api:openrouter/a", effort: "auto" }, fail, conn).map((a) => a.id), ["work"]);
  assert.deepEqual(switchTo({ model: "auto", effort: "auto" }, fail, conn), []); // the chat has another model by now
  assert.deepEqual(switchTo({ model: "api:openrouter/a", effort: "auto" }, fail, null), []);
});

test("removing the default asks who takes over, working ones first", () => {
  assert.deepEqual(heirs(conn, "main").map((a) => a.id), ["work"]);
  assert.deepEqual(heirs(conn, "work"), []);
  assert.deepEqual(heirs({ ...conn, accounts: [conn.accounts[0], conn.accounts[3]] }, "main"), []); // not signed in yet
  assert.deepEqual(heirs({ ...conn, accounts: [conn.accounts[0], conn.accounts[2]] }, "main").map((a) => a.id), ["broken"]);
});

test("popular: six usable providers that are not connected yet", () => {
  const all = ["deepseek", "anthropic", "openai", "google", "openrouter", "mistral", "groq", "xai"].map((id) => ({ id, usable: id !== "mistral" }));
  assert.deepEqual(popular(all, [{ id: "openai" }]).map((x) => x.id), ["anthropic", "google", "openrouter", "deepseek", "groq", "xai"]);
});
