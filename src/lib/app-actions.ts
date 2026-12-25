// The only settings a bot may change for the owner: theme, light/dark, accent, contrast and motion. Pure functions, so the
// screen can apply them to its own prefs, show what changed and offer Undo. Anything else is ignored.
import { isHex, PALETTES } from "./palettes.ts";
import { tr } from "./i18n.ts";

export interface LookPrefs {
  theme: string; // light, dark or auto
  palette: string;
  custom: { accent: string; light: string; dark: string };
  accentHex?: string | null;
  contrast: number;
  motion: boolean;
}

export type AppChange = Partial<{ theme: string; mode: "light" | "dark" | "auto"; accent: string; contrast: number; motion: boolean }>;

/** For the prompt. "theme" is a colour theme, "mode" is light or dark. */
export const APP_PROMPT = [
  "Vraagt de gebruiker het uiterlijk van de app te veranderen, zet dan aan het eind van je antwoord één blok:",
  '```app\n{"mode":"dark"}\n```',
  `Alleen deze velden: theme (${Object.keys(PALETTES).join(", ")}), mode (light, dark, auto), accent (#RRGGBB), contrast (100 tot 150), motion (true of false). Niets anders kun je aanpassen.`,
].join("\n");

export function cleanChange(raw: unknown): AppChange {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: AppChange = {};
  if (typeof a.theme === "string" && Object.hasOwn(PALETTES, a.theme)) out.theme = a.theme;
  if (a.mode === "light" || a.mode === "dark" || a.mode === "auto") out.mode = a.mode;
  if (typeof a.accent === "string" && isHex(a.accent)) out.accent = a.accent;
  if (typeof a.contrast === "number" && a.contrast >= 100 && a.contrast <= 150) out.contrast = Math.round(a.contrast);
  if (typeof a.motion === "boolean") out.motion = a.motion;
  return out;
}

/** Takes the ```app blocks out of an answer. */
export function takeAppActions(text: string): { text: string; change: AppChange } {
  let change: AppChange = {};
  const rest = text.replace(/```app\s*\n([\s\S]*?)```/g, (_, json: string) => {
    try {
      change = { ...change, ...cleanChange(JSON.parse(json)) };
    } catch {
      // not valid: nothing changes
    }
    return "";
  });
  // A block that is still streaming stays out of sight too.
  return { text: rest.replace(/```app\b[\s\S]*$/, "").trim(), change };
}

/** New prefs, the prefs to go back to with Undo, and the notice to show; null when nothing changes. */
export function applyAppChange<T extends LookPrefs>(prefs: T, raw: unknown): { prefs: T; undo: T; notice: string } | null {
  const c = cleanChange(raw);
  const next: T = {
    ...prefs,
    ...(c.theme && { palette: c.theme }),
    ...(c.mode && { theme: c.mode }),
    // An own accent needs the own theme; the two backgrounds stay as they were.
    ...(c.accent && { palette: "custom", custom: { ...prefs.custom, accent: c.accent } }),
    ...(c.accent && prefs.accentHex && { accentHex: null }), // it would hide the new accent
    ...(c.contrast !== undefined && { contrast: c.contrast }),
    ...(c.motion !== undefined && { motion: c.motion }),
  };
  const what = [
    next.theme !== prefs.theme && tr("mode {value}", { value: next.theme }),
    c.theme && next.palette === c.theme && c.theme !== prefs.palette && tr("theme {value}", { value: (PALETTES as Record<string, { name?: string }>)[c.theme].name ?? c.theme }),
    c.accent && (c.accent !== prefs.custom.accent || prefs.palette !== "custom" || prefs.accentHex) && tr("accent {value}", { value: c.accent }),
    next.contrast !== prefs.contrast && tr("contrast {value}%", { value: next.contrast }),
    next.motion !== prefs.motion && (next.motion ? tr("motion on") : tr("motion off")),
  ].filter(Boolean);
  return what.length ? { prefs: next, undo: prefs, notice: tr("Changed: {what}.", { what: what.join(", ") }) } : null;
}
