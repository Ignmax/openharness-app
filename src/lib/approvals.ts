import { createApprovals } from "@/lib/approval-core";
import { describeTool, hardBlockReason } from "@/lib/guard";
import { loadState, updateState } from "@/lib/store";

// A card nobody answers counts as Deny. Well under the 10-minute run cap in src/lib/claude.ts.
export const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

const g = globalThis as typeof globalThis & { __ohApprovals?: ReturnType<typeof createApprovals> };
// One registry per server process: Next can load this module once per route bundle, but /api/chat (which waits)
// and /api/approvals (which decides) must see the same live cards.
export const approvals = (g.__ohApprovals ??= createApprovals({
  load: loadState,
  update: updateState,
  blockReason: hardBlockReason,
  describe: describeTool,
  timeoutMs: APPROVAL_TIMEOUT_MS,
}));
