import { NextResponse } from "next/server";
import { PHONE_COOKIE, pairPhone } from "@/lib/phone";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { code?: unknown } | null;
  const token = typeof body?.code === "string" ? pairPhone(body.code) : null;
  if (!token) return NextResponse.json({ error: "Wrong or expired code." }, { status: 403 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(PHONE_COOKIE, token, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 365 * 24 * 3600 });
  return res;
}
