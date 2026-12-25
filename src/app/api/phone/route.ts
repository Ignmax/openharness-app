// Switching phone access on or off. The guard lets only the Mac itself send a POST here.
import { NextResponse } from "next/server";
import { syncAwake } from "@/lib/awake";
import { loadPhone, newPairCode, setPhoneHost, unpairPhone } from "@/lib/phone";

export const dynamic = "force-dynamic";

const status = () => {
  const s = loadPhone();
  return { host: s.host, paired: !!s.device };
};

export function GET() {
  return NextResponse.json(status());
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { action?: unknown; host?: unknown } | null;
  try {
    let code: string | undefined;
    if (body?.action === "host" && typeof body.host === "string") setPhoneHost(body.host);
    else if (body?.action === "code") code = newPairCode();
    else if (body?.action === "unpair") unpairPhone();
    else return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    syncAwake();
    return NextResponse.json({ ...status(), code });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
