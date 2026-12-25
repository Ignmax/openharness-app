import { useEffect, useState } from "react";

const NONE = new Set<string>();

// The messages live on the server, so words are looked up there. `busy`: no answer for these words yet.
export function useChatSearch(query: string): { ids: Set<string>; busy: boolean } {
  const q = query.trim();
  const [found, setFound] = useState({ q: "", ids: NONE });
  useEffect(() => {
    if (!q) return;
    const stop = new AbortController();
    const wait = setTimeout(async () => {
      const d = await fetch("/api/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q }), signal: stop.signal })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (!stop.signal.aborted) setFound({ q, ids: new Set<string>(d?.ids) });
    }, 150);
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [q]);
  return found.q === q ? { ids: found.ids, busy: false } : { ids: NONE, busy: !!q };
}
