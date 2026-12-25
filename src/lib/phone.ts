// Phone access over Tailscale Serve: one .ts.net host, one paired phone, off until the owner fills in the host.
// Only hashes are stored. No "@/" imports, so node --test can load it.
import { createHash, randomBytes, randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { mark } from "./i18n.ts";
import { constantTimeEquals } from "./request-guard.ts";
import { DATA_DIR, writeFileSecureAtomic } from "./state-core.ts";

export const PHONE_COOKIE = "openharness_phone";
const CODE_MS = 10 * 60_000;
const MAX_TRIES = 5;

export interface PhoneState {
  host: string | null;
  device: string | null;
  code: { hash: string; expires: number; tries: number } | null;
}

const file = () => path.join(DATA_DIR, "phone.json");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const save = (s: PhoneState) => writeFileSecureAtomic(file(), JSON.stringify(s));

export function loadPhone(): PhoneState {
  try {
    return { host: null, device: null, code: null, ...JSON.parse(fs.readFileSync(file(), "utf8")) };
  } catch {
    return { host: null, device: null, code: null }; // missing or unreadable means off
  }
}

/** "" switches phone access off. Another host also unpairs. */
export function setPhoneHost(value: string): void {
  const host = value.trim().toLowerCase().replace(/^https:\/\//, "").replace(/(:\d+)?\/?$/, "");
  if (host && !/^([a-z0-9-]+\.)+ts\.net$/.test(host)) throw new Error(mark("Use the .ts.net name of this Mac."));
  const s = loadPhone();
  if (s.host !== (host || null)) save({ host: host || null, device: null, code: null });
}

export function newPairCode(now = Date.now()): string {
  const s = loadPhone();
  if (!s.host) throw new Error(mark("Phone access is off."));
  const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
  save({ ...s, code: { hash: hash(code), expires: now + CODE_MS, tries: 0 } });
  return code;
}

/** The token for the phone's cookie, or null. A code works once and dies after a few wrong tries. */
export function pairPhone(code: string, now = Date.now()): string | null {
  const s = loadPhone();
  if (!s.host || !s.code || now > s.code.expires || s.code.tries >= MAX_TRIES) return null;
  if (!constantTimeEquals(hash(code.replace(/\s/g, "")), s.code.hash)) {
    save({ ...s, code: { ...s.code, tries: s.code.tries + 1 } });
    return null;
  }
  const token = randomBytes(32).toString("hex");
  save({ ...s, device: hash(token), code: null });
  return token;
}

export const unpairPhone = () => save({ ...loadPhone(), device: null, code: null });

export const isPairedToken = (s: PhoneState, token: string) => !!s.device && constantTimeEquals(hash(token), s.device);
