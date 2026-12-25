export type Shortcut = "chat" | "nav" | "rail" | "usage";
// ⌘N, ⌘B, ⌘⌥B and ⌘U, only with Command: Ctrl+N and Ctrl+B move the text cursor on a Mac.
// Option turns e.key of B into "∫", so with Option the key itself is read from e.code.
export function shortcut(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): Shortcut | null {
  if (!e.metaKey || e.ctrlKey || e.shiftKey) return null;
  if (e.altKey) return e.code === "KeyB" ? "rail" : null;
  return ({ n: "chat", b: "nav", u: "usage" } as const)[e.key.toLowerCase()] ?? null;
}
