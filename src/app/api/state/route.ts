import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { approvals } from "@/lib/approvals";
import { slimState } from "@/lib/slim";
import { loadState, readWorkspaceFiles } from "@/lib/store";
import { tr } from "@/lib/i18n";

// ?thread=<id>: the messages of the one chat that is opened. Without: everything else, 304 when nothing changed.
export async function GET(req: Request) {
  loadState(); // sets the language before the first tr()
  approvals.expireStale();
  const id = new URL(req.url).searchParams.get("thread");
  if (id) {
    const thread = loadState().threads.find((t) => t.id === id);
    return thread ? NextResponse.json({ thread }) : NextResponse.json({ error: tr("This chat no longer exists.") }, { status: 404 });
  }
  const body = JSON.stringify({ state: slimState(loadState()), workspace: readWorkspaceFiles() });
  const etag = `"${createHash("sha1").update(body).digest("base64url")}"`;
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
  return new Response(body, { headers: { "Content-Type": "application/json", ETag: etag } });
}
