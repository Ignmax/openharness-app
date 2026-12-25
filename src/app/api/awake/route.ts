import { NextResponse } from "next/server";
import { syncAwake } from "@/lib/awake";
import { updateState } from "@/lib/store";
import type { EngineSettings } from "@/lib/models";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(syncAwake());
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { on?: unknown } | null;
  if (typeof body?.on !== "boolean") return NextResponse.json({ error: "Missing on." }, { status: 400 });
  updateState((s) => {
    (s.settings as EngineSettings).stayAwake = body.on as boolean;
  });
  return NextResponse.json(syncAwake());
}
