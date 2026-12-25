// Time of a chat in a project list: clock time today, "Yesterday", then the date. "" when there is no usable time.
import { locale, tr } from "../i18n.ts";
export function chatTime(at: number | undefined, now = new Date()): string {
  const d = new Date(at || NaN);
  if (Number.isNaN(d.getTime())) return "";
  const midnight = (x: Date) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000); // round: a day can have 23 or 25 hours
  if (days <= 0) return d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return tr("Yesterday");
  return d.toLocaleDateString(locale(), { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
