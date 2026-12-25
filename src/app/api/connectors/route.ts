import { loadState } from "@/lib/store";
import { NextResponse } from "next/server";
import { ConnectorError, connectorAction, listConnectors } from "@/lib/connectors";
import { tr } from "@/lib/i18n";

// Connectors the owner adds himself. Requests and answers: src/lib/connector-types.ts.
export const dynamic = "force-dynamic";
const MAX_BODY_CHARS = 64_000;

// Only our own messages go out: any other error can quote a key.
function failed(err: unknown) {
  if (err instanceof ConnectorError) return NextResponse.json({ error: err.message }, { status: 400 });
  console.error(`[openharness] connectors: ${err instanceof Error ? err.name : "error"}`);
  return NextResponse.json({ error: tr("Something went wrong. Try again.") }, { status: 500 });
}

export async function GET() {
  loadState(); // sets the language before the first tr()
  try {
    return NextResponse.json(listConnectors());
  } catch (err) {
    return failed(err);
  }
}

export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_CHARS) return NextResponse.json({ error: tr("Request body too large.") }, { status: 413 });
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ConnectorError(tr("Invalid JSON."));
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ConnectorError(tr("Invalid request body."));
    return NextResponse.json(await connectorAction(body as Record<string, unknown>));
  } catch (err) {
    return failed(err);
  }
}
