// Pure request checks used by src/middleware.ts. No imports, so node --test can load it directly.

export const SESSION_COOKIE = "openmuse_session";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface GuardInput {
  method: string;
  pathname: string;
  hostHeader: string | null;
  origin: string | null;
  secFetchSite: string | null;
  secFetchMode: string | null;
  contentType: string | null;
  cookieToken: string | null;
  headerToken: string | null;
}

export type GuardResult =
  | { ok: true; issueCookie: boolean }
  | { ok: false; status: number; error: string };

export function extractHost(headerVal: string | null): string {
  if (!headerVal) return "";
  const trimmed = headerVal.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    return end > 0 ? trimmed.slice(0, end + 1) : trimmed;
  }
  const colonIdx = trimmed.indexOf(":");
  return colonIdx > 0 ? trimmed.slice(0, colonIdx) : trimmed;
}

export function allowedHostsFrom(extra: string): Set<string> {
  const allowed = new Set<string>(LOOPBACK_HOSTS);
  for (const raw of extra.split(",")) {
    const h = extractHost(raw);
    if (h) allowed.add(h);
  }
  return allowed;
}

export function constantTimeEquals(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function fail(status: number, error: string): GuardResult {
  return { ok: false, status, error };
}

export function guardRequest(
  input: GuardInput,
  sessionToken: string,
  allowedHosts: Set<string>,
  envTokenConfigured: boolean
): GuardResult {
  // 1. DNS-rebinding defense: only known Host headers, on every route (pages too).
  const host = extractHost(input.hostHeader);
  if (!host || !allowedHosts.has(host)) return fail(403, "Forbidden host header.");
  const isLoopback = LOOPBACK_HOSTS.has(host);
  if (!isLoopback && !envTokenConfigured) {
    return fail(403, "Non-localhost access requires OPENMUSE_API_TOKEN to be configured on the server.");
  }

  // 2. Never serve anything to cross-site callers.
  const site = (input.secFetchSite || "").toLowerCase();
  if (site === "cross-site") return fail(403, "Cross-site requests are blocked.");

  // 3. Token is always required: HttpOnly cookie (browser UI) or Bearer header (scripts).
  const provided = input.headerToken || input.cookieToken || "";
  const authed = provided.length > 0 && constantTimeEquals(provided, sessionToken);
  const method = input.method.toUpperCase();

  if (!input.pathname.startsWith("/api/")) {
    if (authed) return { ok: true, issueCookie: false };
    // Bootstrap: a real top-level browser visit on loopback receives the session cookie.
    const mode = (input.secFetchMode || "").toLowerCase();
    const browserVisit = method === "GET" && mode === "navigate" && (site === "none" || site === "same-origin");
    if (isLoopback && browserVisit) return { ok: true, issueCookie: true };
    return fail(401, "Unauthorized.");
  }

  if (!authed) return fail(401, "Unauthorized.");

  // 4. Mutations must carry a matching Origin. No Origin (curl, scripts, old clients) is refused.
  if (MUTATING_METHODS.has(method)) {
    if (!input.origin) return fail(403, "Origin header required.");
    let originUrl: URL;
    try {
      originUrl = new URL(input.origin);
    } catch {
      return fail(403, "Malformed Origin header.");
    }
    const hostWithPort = (input.hostHeader || "").trim().toLowerCase();
    if (!allowedHosts.has(extractHost(originUrl.host)) || originUrl.host.toLowerCase() !== hostWithPort) {
      return fail(403, "Cross-origin mutation request blocked.");
    }
    const ct = (input.contentType || "").toLowerCase();
    if (ct && !ct.includes("application/json")) return fail(415, "Content-Type must be application/json.");
  }

  return { ok: true, issueCookie: false };
}
