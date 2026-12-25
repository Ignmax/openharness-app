// What is typed and not sent yet, per chat bar, so it is still there after a reload or a visit to another chat.
const KEY = "oh-drafts";

const all = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") ?? {};
  } catch {
    return {};
  }
};
export const readDraft = (id: string | undefined) => (id && all()[id]) || "";
export function saveDraft(id: string | undefined, text: string) {
  if (!id) return;
  const { [id]: old, ...rest } = all();
  if ((old ?? "") === text) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(text ? { ...rest, [id]: text } : rest));
  } catch {}
}
