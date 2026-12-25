import { NextResponse } from "next/server";
import { cleanCanvas } from "@/lib/canvas";
import { listChanges } from "@/lib/projects/changes";
import { applyFolder, FolderError, runFolder } from "@/lib/projects/folders";
import { sanitizeErrorMessage } from "@/lib/security";
import { loadState, updateState } from "@/lib/store";
import { tr } from "@/lib/i18n";

const items = () => loadState().projects.filter((p) => p.code);

// ?thread=<id>: what changed in that chat's folder. The client never names a path.
export async function GET(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const q = new URL(req.url).searchParams;
    const canvas = q.get("canvas");
    if (canvas) return NextResponse.json({ canvas: cleanCanvas(loadState().projects.find((p) => p.id === canvas && p.code)?.canvas) });
    const id = q.get("thread");
    if (!id) return NextResponse.json({ items: items() });
    const { threads, projects, pendingApprovals } = loadState();
    const thread = threads.find((t) => t.id === id);
    const folder = runFolder(projects.find((p) => p.id === thread?.projectId));
    if (!thread?.codeSince || !folder || !("dir" in folder)) return NextResponse.json({ files: [], more: 0 });
    const seen = pendingApprovals.filter((a) => a.threadId === id && (a.status === "allowed_once" || a.status === "always_allowed")).flatMap((a) => a.card?.diff ?? []);
    return NextResponse.json(await listChanges(folder.dir, thread.codeSince, seen, thread.id));
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
  }
}

// The folder of a Code project: link, create (~/projects/<name>) or unlink. The project itself lives in api/personal.
export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const a = (await req.json()) as Record<string, unknown>;
    // The home folder is never taken from the request.
    updateState((s) => {
      if (a.action !== "canvas") return void applyFolder(s.projects, a);
      const p = s.projects.find((x) => x.id === a.id && x.code);
      if (!p) throw new FolderError(tr("Project not found."));
      p.canvas = cleanCanvas(a.canvas);
    });
    return NextResponse.json({ items: items() });
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: err instanceof FolderError || err instanceof SyntaxError ? 400 : 500 });
  }
}
