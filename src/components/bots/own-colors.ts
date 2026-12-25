// The last own colours of the owner, newest first. Kept in the browser: they are a convenience, not data.
const KEY = "oh-bot-colors";
export const withColors = (list: unknown, used: (string | undefined)[]): string[] =>
  [...new Set([...used, ...(Array.isArray(list) ? list : [])])].filter((c): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/.test(c)).slice(0, 6);
export function ownColors(used: (string | undefined)[] = []): string[] {
  let list: unknown;
  try {
    list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    const next = withColors(list, used);
    if (used.length) localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return withColors(list, used); // private window or full storage
  }
}
