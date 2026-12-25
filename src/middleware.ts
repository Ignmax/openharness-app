import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { SESSION_COOKIE, allowedHostsFrom, guardRequest } from "@/lib/request-guard";
import { PHONE_COOKIE, isPairedToken, loadPhone } from "@/lib/phone";

const ENV_TOKEN = (process.env.OPENMUSE_API_TOKEN || "").trim();
// Lives only in this server process: never written to disk, git or logs. After a restart, reload the page.
const SESSION_TOKEN = ENV_TOKEN || randomBytes(32).toString("hex");

export function middleware(req: NextRequest) {
  const auth = req.headers.get("authorization") || "";
  const headerToken = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : (req.headers.get("x-openmuse-token") || "").trim();

  const phone = loadPhone();
  const result = guardRequest(
    {
      method: req.method,
      pathname: req.nextUrl.pathname,
      hostHeader: req.headers.get("host"),
      origin: req.headers.get("origin"),
      secFetchSite: req.headers.get("sec-fetch-site"),
      secFetchMode: req.headers.get("sec-fetch-mode"),
      contentType: req.headers.get("content-type"),
      cookieToken: req.cookies.get(SESSION_COOKIE)?.value ?? null,
      headerToken: headerToken || null,
      forwardedFor: req.headers.get("x-forwarded-for"),
      forwardedProto: req.headers.get("x-forwarded-proto"),
      phoneCookie: req.cookies.get(PHONE_COOKIE)?.value ?? null,
    },
    SESSION_TOKEN,
    allowedHostsFrom(process.env.OPENMUSE_ALLOWED_HOSTS || ""),
    ENV_TOKEN.length > 0,
    phone.host ? { host: phone.host, paired: (token) => isPairedToken(phone, token) } : undefined
  );

  if (!result.ok) {
    const host = req.headers.get("host") ?? "";
    // A phone that opens the app without being paired goes to the screen where it can.
    if (result.status === 401 && phone.host && host.split(":")[0].toLowerCase() === phone.host && !req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.redirect(`https://${host}/pair`);
    }
    return NextResponse.json(
      { error: result.error },
      {
        status: result.status,
        headers: result.status === 401 ? { "WWW-Authenticate": 'Bearer realm="OpenHarness"' } : undefined,
      }
    );
  }

  const res = NextResponse.next();
  res.headers.set("Cache-Control", "no-store");
  if (result.issueCookie) {
    res.cookies.set(SESSION_COOKIE, SESSION_TOKEN, { httpOnly: true, sameSite: "strict", path: "/" });
  }
  return res;
}

export const config = {
  runtime: "nodejs",
  // Every route incl. the page (which renders SOUL/MEMORY), except static build assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|assets/).*)"],
};
