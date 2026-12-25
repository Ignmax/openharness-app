import { NextResponse } from "next/server";
import { loadState, readWorkspaceFiles, writeWorkspaceFile } from "@/lib/store";
import { cleanFact, memoryClear, memoryEdit, memoryList, memoryRemove } from "@/lib/memory";
import { sanitizeErrorMessage } from "@/lib/security";
import { listSkills } from "@/lib/skills";
import { tr } from "@/lib/i18n";

const MAX_WORKSPACE_BYTES = 256 * 1024;

// `stored` is everything the bots remember, so the owner can see and remove it.
export async function GET() {
  loadState(); // sets the language before the first tr()
  const workspace = readWorkspaceFiles();
  return NextResponse.json({ workspace, stored: memoryList(), skills: listSkills() });
}

export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const body = (await req.json()) as {
      kind: "soul" | "memory" | "heartbeat";
      content: string;
      action?: string;
      fact?: string;
      facts?: string[];
      next?: string;
      count?: number;
    };
    if (body.action === "memory.remove") {
      memoryRemove(...(Array.isArray(body.facts) ? body.facts : [body.fact]).map(String)); // several in one request: a closing window gets no second one
      return NextResponse.json({ stored: memoryList() });
    }
    if (body.action === "memory.clear") {
      if (!memoryClear(Number(body.count))) return NextResponse.json({ error: tr("The memory changed in the meantime. Look again first.") }, { status: 409 });
      return NextResponse.json({ stored: memoryList() });
    }
    if (body.action === "memory.edit") {
      if (typeof body.next !== "string" || !cleanFact(body.next)) return NextResponse.json({ error: tr("Write something to remember.") }, { status: 400 });
      if (!memoryEdit(String(body.fact), body.next)) return NextResponse.json({ error: tr("This memory is already gone.") }, { status: 404 });
      return NextResponse.json({ stored: memoryList() });
    }
    // MEMORY.md and SOUL.md are the start of CORE.md and are never overwritten from here.
    if (body.kind !== "heartbeat") {
      return NextResponse.json({ error: tr("Invalid workspace file kind.") }, { status: 400 });
    }
    if (typeof body.content !== "string") {
      return NextResponse.json({ error: tr("Workspace content must be a string.") }, { status: 400 });
    }
    if (Buffer.byteLength(body.content, "utf8") > MAX_WORKSPACE_BYTES) {
      return NextResponse.json(
        { error: tr("Workspace file exceeds 256 KB size limit.") },
        { status: 413 }
      );
    }
    const workspace = writeWorkspaceFile(body.kind, body.content);
    return NextResponse.json({ workspace });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err) },
      { status: 500 }
    );
  }
}
