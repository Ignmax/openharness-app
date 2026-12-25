// The permission modes of a chat, apart from permissions.ts so the picker can use them in the browser.
import { mark } from "./i18n.ts";
export const PERMISSION_MODES = [
  { id: "supervised", label: mark("Supervised"), hint: mark("Ask before every change") },
  { id: "acceptEdits", label: mark("Accept edits"), hint: mark("Edit files, ask for the rest") },
  { id: "auto", label: mark("Auto"), hint: mark("Edits, reading and safe commands") },
  { id: "fullAccess", label: mark("Full access"), hint: mark("Ask only for risky steps") },
  { id: "bypass", label: mark("Bypass"), hint: mark("Ask only for money, deleting and sending") },
] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number]["id"];
export const toMode = (v: unknown): PermissionMode => PERMISSION_MODES.find((m) => m.id === v)?.id ?? "supervised";
/** A chat without a choice runs in Bypass; a task that starts by itself stays careful. An unknown value does too. */
export const modeOf = (t?: { mode?: unknown; task?: string }): PermissionMode => (t && t.mode === undefined && !t.task ? "bypass" : toMode(t?.mode));
