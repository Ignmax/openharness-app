import test from "node:test";
import assert from "node:assert/strict";

import { allowedHostsFrom, guardRequest } from "../src/lib/request-guard.ts";

const TOKEN = "a".repeat(64);
const HOSTS = allowedHostsFrom("");
const base = {
  method: "GET",
  pathname: "/api/state",
  hostHeader: "127.0.0.1:3000",
  origin: null,
  secFetchSite: "same-origin",
  secFetchMode: "cors",
  contentType: null,
  cookieToken: TOKEN,
  headerToken: null,
};
const run = (over, envToken = false) => guardRequest({ ...base, ...over }, TOKEN, HOSTS, envToken);
const post = { method: "POST", origin: "http://127.0.0.1:3000", contentType: "application/json" };

test("API needs the token, also on 127.0.0.1", () => {
  assert.equal(run({}).ok, true);
  assert.equal(run({ cookieToken: null }).status, 401);
  assert.equal(run({ cookieToken: "wrong" }).status, 401);
  assert.equal(run({ cookieToken: null, headerToken: TOKEN }).ok, true);
});

test("mutations need a matching Origin", () => {
  assert.equal(run(post).ok, true);
  assert.equal(run({ ...post, origin: null }).status, 403);
  assert.equal(run({ ...post, origin: "http://evil.example" }).status, 403);
  assert.equal(run({ ...post, origin: "http://127.0.0.1:4000" }).status, 403);
  assert.equal(run({ ...post, origin: "not a url" }).status, 403);
  assert.equal(run({ ...post, contentType: "text/plain" }).status, 415);
  assert.equal(run({ ...post, cookieToken: null }).status, 401);
});

test("host and cross-site checks run on every route", () => {
  assert.equal(run({ hostHeader: "evil.example" }).status, 403);
  assert.equal(run({ pathname: "/", hostHeader: "rebind.evil.example:3000" }).status, 403);
  assert.equal(run({ secFetchSite: "cross-site" }).status, 403);
});

test("page: browser visit on loopback gets the cookie, others do not", () => {
  const page = { pathname: "/", cookieToken: null };
  const visit = run({ ...page, secFetchMode: "navigate", secFetchSite: "none" });
  assert.deepEqual(visit, { ok: true, issueCookie: true });
  assert.equal(run({ ...page, secFetchMode: "navigate", secFetchSite: "same-origin" }).ok, true);
  assert.equal(run({ ...page, secFetchMode: null, secFetchSite: null }).status, 401); // plain curl
  assert.equal(run({ ...page, secFetchMode: "cors", secFetchSite: "same-origin" }).status, 401);
  assert.deepEqual(run({ pathname: "/" }), { ok: true, issueCookie: false });
});

test("non-loopback host never gets a cookie and needs OPENMUSE_API_TOKEN", () => {
  const remote = allowedHostsFrom("muse.example.com");
  const visit = { ...base, pathname: "/", hostHeader: "muse.example.com", cookieToken: null, secFetchMode: "navigate", secFetchSite: "none" };
  assert.equal(guardRequest(visit, TOKEN, remote, false).status, 403);
  assert.equal(guardRequest(visit, TOKEN, remote, true).status, 401);
});
