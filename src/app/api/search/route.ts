import { NextResponse } from "next/server";
import { sanitizeErrorMessage } from "@/lib/security";
import { searchThreads } from "@/lib/slim";
import { loadState } from "@/lib/store";

// The browser does not have the messages, so words are looked up here. POST: what is searched stays out of logs.
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as { q?: unknown } | null;
    return NextResponse.json({ ids: searchThreads(loadState().threads, typeof body?.q === "string" ? body.q.slice(0, 200) : "") });
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
  }
}
