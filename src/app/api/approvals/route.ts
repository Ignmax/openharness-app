import { NextResponse } from "next/server";
import { approvals } from "@/lib/approvals";
import { loadState } from "@/lib/store";
import { sanitizeErrorMessage } from "@/lib/security";
import { tr } from "@/lib/i18n";

// Approve or Deny on an engine card. Only these two: "always allow" would undo approval per action.
export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const body = (await req.json()) as { approvalId?: unknown; decision?: unknown; answers?: unknown };
    if (typeof body.approvalId !== "string" || (body.decision !== "deny" && body.decision !== "allow_once")) {
      return NextResponse.json({ error: tr("Invalid request.") }, { status: 400 });
    }
    const r = approvals.decide(body.approvalId, body.decision === "allow_once", body.answers);
    if (!r) return NextResponse.json({ error: tr("Card not found.") }, { status: 404 });
    if ("error" in r) return NextResponse.json(r, { status: 400 });
    const history = loadState().approvalsHistory;
    // A second click on a card that already has its answer changes nothing and is no error.
    if (!r.live && r.approval.status !== "allowed_once" && r.approval.status !== "denied") {
      // Nothing waits on this card any more (Stop, timeout, restart): never record it as allowed.
      return NextResponse.json({ error: tr("This request has expired."), approval: r.approval, approvalsHistory: history }, { status: 410 });
    }
    return NextResponse.json({ approval: r.approval, approvalsHistory: history });
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
  }
}
