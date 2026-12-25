// The network side of the connectors: which addresses are allowed, and the search in the public MCP registry.
import { lookup } from "node:dns/promises";
import type { ClientRequest, RequestOptions } from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { cleanLabel, type RegistryEntry, type RegistryHeader, type RegistryRemote, type SearchResponse } from "./connector-types.ts";
import { tr } from "./i18n.ts";

export class ConnectorError extends Error {}

const LOCAL4 = new BlockList();
// Public IPv6 is 2000::/3, and NAT64 (64:ff9b::/96), where a network carries IPv4 addresses. Mapped addresses (::ffff:) are outside both.
const PUBLIC6 = new BlockList();
PUBLIC6.addSubnet("2000::", 3, "ipv6");
PUBLIC6.addSubnet("64:ff9b::", 96, "ipv6");
// Inside 2000::/3 these carry an IPv4 address or are reserved.
const LOCAL6 = new BlockList();
for (const [ip, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) LOCAL6.addSubnet(ip, bits, "ipv6");
for (const [ip, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  LOCAL4.addSubnet(ip, bits, "ipv4");
  LOCAL6.addSubnet(`64:ff9b::${ip}`, 96 + bits, "ipv6"); // the same address, behind NAT64
}

export function isPublicIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !LOCAL4.check(ip, "ipv4");
  return v === 6 && !ip.includes("%") && PUBLIC6.check(ip, "ipv6") && !LOCAL6.check(ip, "ipv6");
}

type Lookup = (host: string) => Promise<{ address: string }[]>;
const dns: Lookup = (host) => lookup(host, { all: true });

// The shape of an address, without asking the network.
export function parseServerUrl(raw: unknown): URL {
  const text = typeof raw === "string" ? raw.trim() : "";
  // Braces: an unfilled {variable}, or ${VAR}, which claude replaces with what is in the environment (checked 24-12).
  if (/[{}]/.test(text) || /%7[bd]/i.test(text)) throw new ConnectorError(tr("Fill in the parts between { } in the address first."));
  if (!text || text.length > 2048 || /[\s\p{Cc}\\]/u.test(text) || !URL.canParse(text)) throw new ConnectorError(tr("This is not a valid address."));
  const url = new URL(text);
  if (url.protocol !== "https:") throw new ConnectorError(tr("The address must start with https://."));
  if (url.username || url.password) throw new ConnectorError(tr("Put the key in a header, not in the address."));
  url.hash = "";
  return url;
}

const REFUSED = tr("This address is on your own Mac or network. Only public addresses work.");
const bare = (url: URL) => url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();

// For a clear message up front. What counts is openPublic: it checks again at the connection itself.
export async function checkAddress(raw: unknown, find: Lookup = dns): Promise<string> {
  const url = parseServerUrl(raw);
  const host = bare(url);
  const refused = new ConnectorError(REFUSED);
  if (isIP(host)) {
    if (!isPublicIp(host)) throw refused;
    return url.href;
  }
  if (!host.includes(".") || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) throw refused;
  let timer: NodeJS.Timeout | undefined;
  const found = await Promise.race([find(host), new Promise<never>((_, no) => (timer = setTimeout(no, 5000)))])
    .catch(() => [])
    .finally(() => clearTimeout(timer));
  if (!found.length) throw new ConnectorError(tr("{host} could not be found. Check the address and your connection.", { host }));
  if (!found.every((a) => isPublicIp(a.address))) throw refused;
  return url.href;
}

export type Open = (url: string, o: RequestOptions) => ClientRequest;
// The socket goes to exactly the addresses that were checked, so a name that changes its DNS answer gains nothing.
export const pinned = (find: Lookup = dns): LookupFunction => (host, o, done) => {
  find(host).then(
    (found) => {
      if (!found.length || !found.every((a) => isPublicIp(a.address))) return done(new ConnectorError(REFUSED), "");
      const all = found.map((a) => ({ address: a.address, family: isIP(a.address) }));
      if (o.all) done(null, all);
      else done(null, all[0].address, all[0].family);
    },
    (err) => done(err, ""),
  );
};
/** The only way out to an own connector. Never follows a redirect. */
export const openPublic: Open = (raw, o) => {
  const url = parseServerUrl(raw);
  const host = bare(url);
  if (isIP(host) && !isPublicIp(host)) throw new ConnectorError(REFUSED); // no lookup happens for an address in numbers
  return https.request(url, { ...o, agent: false, lookup: pinned() });
};

// A server that redirects is refused by the relay; this tells it when the owner adds it. Sent without the
// secrets. No answer is no reason to refuse: Test says what is wrong then.
export async function checkRedirect(url: string, kind: "http" | "sse", timeoutMs = 8000, open: Open = openPublic): Promise<void> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "1" } } });
  const res = await new Promise<{ status: number; location: string } | null>((resolve) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const req = open(url, { method: kind === "http" ? "POST" : "GET", headers: { accept: "application/json, text/event-stream", "content-type": "application/json" }, signal });
    req.on("error", () => resolve(null));
    req.on("response", (r) => {
      resolve({ status: r.statusCode ?? 0, location: r.headers.location ?? "" });
      req.destroy();
    });
    req.end(kind === "http" ? body : undefined);
  });
  if (!res || res.status < 300 || res.status > 399 || res.status === 304) return;
  const to = res.location;
  const where = URL.canParse(to, url) ? cleanLabel(new URL(to, url).host, 100) : "";
  throw new ConnectorError(where ? tr("This address redirects to {where}. Use the final address instead.", { where }) : tr("This address redirects. Use the final address instead."));
}

// === registry ===
const REGISTRY = "https://registry.modelcontextprotocol.io/v0.1/servers";
const MAX_BYTES = 2_000_000;
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown, max: number) => (typeof v === "string" ? cleanLabel(v, max) : "");

function remoteOf(r: Obj): RegistryRemote[] {
  const kind = r.type === "streamable-http" ? "http" : r.type === "sse" ? "sse" : null;
  if (!kind || typeof r.url !== "string" || r.url.length > 2048) return [];
  let addable = true;
  try {
    parseServerUrl(r.url);
  } catch {
    addable = false;
  }
  const headers: RegistryHeader[] = list(r.headers).slice(0, 10).map((h) => ({ name: text(h.name, 64), description: text(h.description, 200), required: h.isRequired === true, secret: h.isSecret === true, value: text(h.value, 200) }));
  return [{ kind, url: r.url.replace(/[\p{Cc}\p{Cf}]/gu, ""), headers, addable }];
}

export function parseRegistry(raw: unknown): SearchResponse {
  const results = list(obj(raw).servers).flatMap((x): RegistryEntry[] => {
    const s = obj(x.server);
    const meta = obj(obj(x._meta)["io.modelcontextprotocol.registry/official"]);
    const id = text(s.name, 200);
    if (!id || meta.status !== "active" || meta.isLatest !== true) return [];
    const remotes = list(s.remotes).slice(0, 5).flatMap(remoteOf);
    const addable = remotes.some((r) => r.addable);
    const website = text(s.websiteUrl, 500);
    const reason = remotes.length ? tr("Its address needs values OpenHarness cannot fill in.") : tr("This one has to be installed on your Mac. OpenHarness does not do that.");
    return [{ id, name: text(s.title, 80) || id, description: text(s.description, 300), version: text(s.version, 40), website: /^https:\/\//.test(website) ? website : "", remotes, addable, ...(!addable && { reason }) }];
  });
  const next = obj(obj(raw).metadata).nextCursor;
  return { results, nextCursor: typeof next === "string" && next ? next : null };
}

export async function searchRegistry(o: { query?: unknown; limit?: unknown; cursor?: unknown }, get: typeof fetch = fetch): Promise<SearchResponse> {
  const query = typeof o.query === "string" ? o.query.trim() : "";
  if (!query || query.length > 100 || /\p{Cc}/u.test(query)) throw new ConnectorError(tr("Type 1 to 100 characters to search."));
  if (o.cursor !== undefined && o.cursor !== null && (typeof o.cursor !== "string" || o.cursor.length > 500 || /\p{Cc}/u.test(o.cursor))) throw new ConnectorError(tr("This page of results is not valid."));
  const limit = Number.isInteger(o.limit) ? Math.min(50, Math.max(1, o.limit as number)) : 20;
  const params = new URLSearchParams({ search: query, limit: String(limit), version: "latest", ...(o.cursor ? { cursor: o.cursor as string } : {}) });
  try {
    const res = await get(`${REGISTRY}?${params}`, { headers: { accept: "application/json" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok || !res.body) throw new Error();
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > MAX_BYTES) throw new Error();
      parts.push(part);
    }
    return parseRegistry(JSON.parse(Buffer.concat(parts).toString("utf8")));
  } catch {
    throw new ConnectorError(tr("The connector list could not be loaded. Try again later."));
  }
}
