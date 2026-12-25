import { NextResponse } from "next/server";
import { getAuthStatus } from "@/lib/claude";
import { cliStore } from "@/lib/cli-accounts";
import { freeConfig } from "@/lib/free-llm";
import { DEFAULT_MODEL } from "@/lib/claude-stream";
import { dirExists, quickStatus, VAULT_DIR } from "@/lib/local-context";
import { loadState } from "@/lib/store";

// Only when a bot uses Obsidian: can the app read the vault, and are notes still in iCloud?
async function vaultState() {
  if (!loadState().bots.some((b) => b.connectors.includes("obsidian"))) return null;
  if (!(await dirExists(VAULT_DIR))) return { state: "missing", total: 0, away: 0 };
  const st = await quickStatus(VAULT_DIR);
  if (!st) return null; // the first look is still running
  return { state: st.denied ? "denied" : st.away.length ? "icloud" : "ok", total: st.total, away: st.away.length };
}

export const dynamic = "force-dynamic";

// Login check for the UI: no model call, so it costs no plan limit.
export async function GET(req: Request) {
  const force = new URL(req.url).searchParams.get("refresh") === "1";
  const s = await getAuthStatus(force, cliStore.info("claude")!.defaultAccount); // the login a new chat uses
  return NextResponse.json({
    vault: await vaultState(),
    loggedIn: s.loggedIn,
    authMethod: s.authMethod,
    expiresAt: s.expiresAt,
    model: DEFAULT_MODEL,
    error: s.error ?? null,
    freeModels: freeConfig(process.env) !== null, // the key itself never leaves the server
  });
}
