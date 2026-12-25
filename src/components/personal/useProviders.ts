import { useEffect, useSyncExternalStore } from "react";
import type { Conn, Found } from "@/lib/providers";
import { tr } from "@/lib/i18n";

interface Providers {
  connected: Conn[] | null; // null: not loaded yet
  claude: Conn | null;
  found: Found[];
  error: string;
}
const EMPTY: Providers = { connected: null, claude: null, found: [], error: "" };

// One copy for Settings, the model picker and the usage popover: the GET looks around on this Mac, so it only runs when needed and after a change.
let now = EMPTY;
let busy: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publish = (next: Providers) => {
  now = next;
  listeners.forEach((f) => f());
};

export function loadProviders(): Promise<void> {
  const get = async () => {
    try {
      const res = await fetch("/api/providers");
      if (!res.ok) throw new Error();
      publish({ ...(await res.json()), error: "" });
    } catch {
      publish({ ...now, error: tr("The providers could not be loaded.") });
    }
  };
  // A read that already runs may be older than the change you just made, so wait for it and read again.
  const run = (busy ?? Promise.resolve()).then(get).finally(() => {
    if (busy === run) busy = null;
  });
  return (busy = run);
}

export function useProviders(wanted = true): Providers {
  const state = useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => now,
    () => EMPTY
  );
  useEffect(() => {
    if (wanted && !now.connected && !busy) void loadProviders();
  }, [wanted]);
  return state;
}

export const connOf = ({ connected, claude }: Pick<Providers, "connected" | "claude">, id: string) => (id === "claude" ? claude : connected?.find((c) => c.id === id)) ?? null;

type Action =
  | { action: "test"; id: string; key: string }
  | { action: "save"; id: string; key: string; name?: string; account?: string }
  | { action: "use"; id: string }
  | { action: "add-login"; id: string; name: string }
  | { action: "check-login" | "default"; id: string; account: string }
  | { action: "rename"; id: string; account: string; name: string }
  | { action: "refresh" | "remove"; id: string; account?: string };

// The server answers 200 with { ok: false } when a key or login is refused.
export async function providerAction(body: Action): Promise<{ ok: boolean; error?: string; account?: string }> {
  try {
    const res = await fetch("/api/providers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const { ok, error, account } = await res.json();
    // A check that failed also changes what the list says.
    if (body.action === "refresh" || body.action === "check-login" || (ok && body.action !== "test")) await loadProviders();
    return ok ? { ok: true, account } : { ok: false, error: error || tr("That did not work.") };
  } catch {
    return { ok: false, error: tr("Lost the connection to the app.") };
  }
}
