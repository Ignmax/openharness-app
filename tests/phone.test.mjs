import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-phone-"));
process.env.OPENHARNESS_DATA = tmp;
const { isPairedToken, loadPhone, newPairCode, pairPhone, setPhoneHost, unpairPhone } = await import("../src/lib/phone.ts");
const { allowedHostsFrom, guardRequest } = await import("../src/lib/request-guard.ts");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HOST = "mac.tail1234.ts.net";
// What the middleware does.
const run = (over) => {
  const s = loadPhone();
  return guardRequest(
    { method: "GET", pathname: "/", hostHeader: `${HOST}:8444`, origin: null, secFetchSite: "none", secFetchMode: "navigate", contentType: null, cookieToken: null, headerToken: null, forwardedFor: "100.64.0.2", forwardedProto: "https", phoneCookie: null, ...over },
    "desktop-token",
    allowedHostsFrom(""),
    false,
    s.host ? { host: s.host, paired: (t) => isPairedToken(s, t) } : undefined
  );
};
const post = (pathname, phoneCookie) => run({ method: "POST", pathname, phoneCookie, origin: `https://${HOST}:8444`, contentType: "application/json", secFetchSite: "same-origin" });

test("off by default, and only a .ts.net name switches it on", () => {
  assert.equal(run({}).status, 403);
  assert.throws(() => setPhoneHost("evil.example.com"));
  assert.throws(() => newPairCode());
  setPhoneHost(`https://${HOST}:8444/`);
  assert.equal(loadPhone().host, HOST);
});

test("an unpaired phone gets the pairing screen and nothing else, never a cookie", () => {
  assert.equal(run({}).status, 401);
  assert.equal(run({ pathname: "/api/state", cookieToken: "desktop-token" }).status, 401);
  assert.equal(run({ pathname: "/api/state", headerToken: "desktop-token" }).status, 401);
  assert.deepEqual(run({ pathname: "/pair" }), { ok: true, issueCookie: false });
  assert.equal(post("/api/phone/pair").ok, true);
  assert.equal(post("/api/approvals").status, 401);
});

test("a caller from elsewhere that names this Mac localhost, or an unknown host, is refused", () => {
  for (const hostHeader of ["127.0.0.1:3000", "localhost", "other.tail1234.ts.net"]) assert.equal(run({ hostHeader }).status, 403, hostHeader);
  assert.equal(run({ hostHeader: "127.0.0.1", forwardedProto: "http" }).status, 403); // the address alone gives it away
  // The Mac itself still works, with what Next fills in for a local request.
  for (const forwardedFor of ["127.0.0.1", "::1", "::ffff:127.0.0.1", null]) {
    assert.deepEqual(run({ hostHeader: "127.0.0.1:3000", forwardedFor, forwardedProto: "http" }), { ok: true, issueCookie: true }, String(forwardedFor));
  }
});

test("a code works once, expires and dies after wrong tries; unpairing shuts the phone out", () => {
  const wrong = (c) => (c === "00000000" ? "11111111" : "00000000");
  const spent = newPairCode();
  for (let i = 0; i < 5; i++) assert.equal(pairPhone(wrong(spent)), null);
  assert.equal(pairPhone(spent), null);
  assert.equal(pairPhone(newPairCode(0), 11 * 60_000), null);
  const code = newPairCode();
  const token = pairPhone(code);
  assert.ok(token);
  assert.equal(pairPhone(code), null);
  assert.ok(!fs.readFileSync(path.join(tmp, "phone.json"), "utf8").includes(token));

  assert.deepEqual(run({ phoneCookie: token }), { ok: true, issueCookie: false });
  for (const p of ["/api/chat", "/api/approvals", "/api/awake", "/api/personal"]) assert.equal(post(p, token).ok, true, p);
  for (const p of ["/api/phone", "/api/providers", "/api/connectors"]) assert.equal(post(p, token).status, 403, p);
  assert.equal(run({ method: "POST", pathname: "/api/chat", phoneCookie: token, origin: "https://evil.example.com", contentType: "application/json", secFetchSite: "same-origin" }).status, 403);
  // Its token is worth nothing on the Mac's own address.
  assert.equal(run({ pathname: "/api/state", hostHeader: "127.0.0.1", forwardedFor: "127.0.0.1", forwardedProto: "http", cookieToken: token, phoneCookie: token }).status, 401);

  unpairPhone();
  assert.equal(run({ pathname: "/api/state", phoneCookie: token }).status, 401);
  setPhoneHost("");
  assert.equal(run({ phoneCookie: token }).status, 403);
});
