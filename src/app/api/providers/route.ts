import { loadState } from "@/lib/store";
import { NextResponse } from "next/server";
import { getAuthStatus, stopAccount } from "@/lib/claude";
import { searchCatalog } from "@/lib/provider-catalog";
import { scrubKey } from "@/lib/provider-keys";
import { getDetailOrLocal, getProvidersOverview, handleProviderAction } from "@/lib/provider-service";
import { tr } from "@/lib/i18n";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 8_192;

export async function GET(req: Request) {
  loadState(); // sets the language before the first tr()
  const params = new URL(req.url).searchParams;
  if (params.has("id")) {
    const detail = getDetailOrLocal(params.get("id") ?? "");
    if (!detail) return NextResponse.json({ error: tr("Unknown provider.") }, { status: 404 });
    return NextResponse.json(detail);
  }
  if (params.has("q")) {
    return NextResponse.json({ results: searchCatalog(params.get("q") ?? "") });
  }
  const overview = await getProvidersOverview({ found: { getClaudeAuth: () => getAuthStatus() }, claudeStatus: (account) => getAuthStatus(false, account) });
  return NextResponse.json(overview);
}

export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json({ ok: false, error: tr("Request body too large.") }, { status: 413 });
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: tr("Invalid JSON.") }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ ok: false, error: tr("Invalid request body.") }, { status: 400 });
  }
  const payload = body as Record<string, unknown>;
  const rawKey = typeof payload.key === "string" ? payload.key : undefined;
  try {
    const result = await handleProviderAction(payload, {
      claudeStatus: (account) => getAuthStatus(true, account), // the owner asked for this check: no cached answer
      onRemoved: (provider, account) => provider === "claude" && stopAccount(account),
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: scrubKey(err instanceof Error ? err.message : tr("Request failed."), rawKey) },
      { status: 500 }
    );
  }
}
