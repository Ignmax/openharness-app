import React from "react";
import { approvals } from "@/lib/approvals";
import { slimState } from "@/lib/slim";
import { loadState, readWorkspaceFiles } from "@/lib/store";
import { OpenHarnessApp } from "@/components/OpenHarnessApp";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  approvals.expireStale(); // cards from before a restart can no longer be answered
  const state = slimState(loadState());
  const workspace = readWorkspaceFiles();

  return <OpenHarnessApp initialState={state} initialWorkspace={workspace} />;
}
