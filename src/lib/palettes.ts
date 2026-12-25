import { cleanBackdrop } from "./backdrop.ts";
// Colour themes for Personal. mono, rose, grove, ocean, ember and iris are the palettes of T3 Code
// (MIT, Copyright (c) 2026 T3 Tools Inc., see ASSETS_PROVENANCE.md), reduced to the roles this app paints.
// mono is their "T3 Code" as index.css paints it on the web, rose is their "T3 Chat"; the ids are saved, so they stay.
// No "@/" imports, so node --test can load it directly.
export interface Palette {
  sheet: string;
  frame: string;
  pop: string;
  soft: string;
  sel: string;
  hover: string; // a row under the pointer
  track: string;
  line: string;
  input: string; // the edge of a field
  ink: string;
  muted: string;
  accent: string;
  on: string; // text on accent
  me: string; // your own message
  meInk: string;
  send: string;
  sendInk: string;
}
export type Mode = "light" | "dark";
export const PALETTES = {
  // The same values as .oh2-vars in personal.css.
  classic: {
    light: { sheet: "#FFFFFF", frame: "#EDF1F6", pop: "#FFFFFF", soft: "#F3F6FA", sel: "#FFFFFF", hover: "#E4EAF2", track: "#E6EBF2", line: "#E2E7EE", input: "#CBD3DF", ink: "#12161D", muted: "#586273", accent: "#2563EB", on: "#FFFFFF", me: "#2563EB", meInk: "#FFFFFF", send: "#2563EB", sendInk: "#FFFFFF" },
    dark: { sheet: "#1A1E25", frame: "#12151A", pop: "#222831", soft: "#262C36", sel: "#2B323D", hover: "#1D222A", track: "#343C48", line: "#2C333D", input: "#434D5B", ink: "#E9EDF3", muted: "#A0ABBB", accent: "#2563EB", on: "#FFFFFF", me: "#2563EB", meInk: "#FFFFFF", send: "#2563EB", sendInk: "#FFFFFF" },
  },
  mono: {
    light: { sheet: "#FCFCFC", frame: "#FAFAFA", pop: "#FFFFFF", soft: "#FAFAFA", sel: "#FFFFFF", hover: "#FCFCFC", track: "#F4F4F5", line: "#E4E4E7", input: "#D4D4D8", ink: "#27272A", muted: "#71717B", accent: "#1B4ED8", on: "#FFFFFF", me: "#EBEBED", meInk: "#27272A", send: "#1B4ED8", sendInk: "#FFFFFF" },
    dark: { sheet: "#000000", frame: "#000000", pop: "#111111", soft: "#111111", sel: "#1A1B1B", hover: "#131313", track: "#141414", line: "#191919", input: "#2E2E2E", ink: "#F5F5F5", muted: "#818181", accent: "#346BF1", on: "#FFFFFF", me: "#1E1E1E", meInk: "#F5F5F5", send: "#346BF1", sendInk: "#FFFFFF" },
  },
  rose: {
    light: { sheet: "#FDF7FD", frame: "#F2E1F4", pop: "#FFFFFF", soft: "#F3E6F5", sel: "#F8F8F7", hover: "#F8F8F7", track: "#ECCFE3", line: "#EEE1ED", input: "#E7C1DC", ink: "#501854", muted: "#AC1668", accent: "#DB2777", on: "#FFFFFF", me: "#F7DEF2", meInk: "#492C61", send: "#DB2777", sendInk: "#FFFFFF" },
    dark: { sheet: "#1F1A24", frame: "#171018", pop: "#100A0E", soft: "#362D3D", sel: "#261922", hover: "#261922", track: "#463753", line: "#27242C", input: "#302029", ink: "#F9F8FB", muted: "#E7D0DD", accent: "#A3004C", on: "#FBD0E8", me: "#2B2431", meInk: "#F2EBFA", send: "#A3004C", sendInk: "#FBD0E8" },
  },
  grove: {
    light: { sheet: "#F3F7F4", frame: "#E2EDE7", pop: "#E7E9E8", soft: "#E6F0EA", sel: "#BAD7C9", hover: "#CAE0D5", track: "#D5E6DD", line: "#CBD5D1", input: "#BECBC5", ink: "#241523", muted: "#746C73", accent: "#1B7D50", on: "#FFFAFF", me: "#CCE1D7", meInk: "#241523", send: "#8F6410", sendInk: "#FFFAFF" },
    dark: { sheet: "#1B2821", frame: "#21362B", pop: "#444D49", soft: "#253E31", sel: "#2F5641", hover: "#2A4938", track: "#325C46", line: "#415F4F", input: "#4F725F", ink: "#FFFAFF", muted: "#919595", accent: "#69D69A", on: "#241523", me: "#37664D", meInk: "#FFFAFF", send: "#E3B34E", sendInk: "#241523" },
  },
  ocean: {
    light: { sheet: "#F5F7F8", frame: "#E4ECF2", pop: "#E8E9EB", soft: "#E8EFF4", sel: "#BED4E5", hover: "#CDDDEA", track: "#D8E4EE", line: "#CDD4DC", input: "#C0C9D4", ink: "#241523", muted: "#746C75", accent: "#2672AF", on: "#FFFAFF", me: "#D0DFEB", meInk: "#241523", send: "#0A6F75", sendInk: "#FFFAFF" },
    dark: { sheet: "#17212B", frame: "#1E2D3B", pop: "#414851", soft: "#233544", sel: "#2F495F", hover: "#283E50", track: "#324E66", line: "#405567", input: "#4F677B", ink: "#FFFAFF", muted: "#8D8F97", accent: "#70B9EE", on: "#241523", me: "#375871", meInk: "#FFFAFF", send: "#5BD0D6", sendInk: "#241523" },
  },
  ember: {
    light: { sheet: "#F9F7F5", frame: "#F3EAE5", pop: "#ECE9E9", soft: "#F4EDE9", sel: "#E5CCC0", hover: "#EAD8CF", track: "#EEE0D9", line: "#DDD2CE", input: "#D4C6C1", ink: "#241523", muted: "#766C74", accent: "#AE552A", on: "#FFFAFF", me: "#EBDAD1", meInk: "#241523", send: "#B23535", sendInk: "#FFFAFF" },
    dark: { sheet: "#291E1A", frame: "#39281F", pop: "#4F4543", soft: "#432E23", sel: "#5D3F2D", hover: "#4F3528", track: "#644330", line: "#664C3F", input: "#7A5D4D", ink: "#FFFAFF", muted: "#968E8F", accent: "#F09A64", on: "#241523", me: "#704B34", meInk: "#FFFAFF", send: "#F78A7A", sendInk: "#241523" },
  },
  iris: {
    light: { sheet: "#F8F7F9", frame: "#EDEAF4", pop: "#EBE9ED", soft: "#F0EDF6", sel: "#D4CCE8", hover: "#DED8ED", track: "#E5E0F0", line: "#D6D1DE", input: "#CCC5D6", ink: "#241523", muted: "#766C76", accent: "#7253B9", on: "#FFFAFF", me: "#E0D9EE", meInk: "#241523", send: "#A82C87", sendInk: "#FFFAFF" },
    dark: { sheet: "#1D1929", frame: "#272139", pop: "#454250", soft: "#2D2643", sel: "#3F345E", hover: "#352C4F", track: "#433765", line: "#4D4366", input: "#5D527B", ink: "#FFFAFF", muted: "#8E8A95", accent: "#9D7DF2", on: "#241523", me: "#4B3D72", meInk: "#FFFAFF", send: "#F099D8", sendInk: "#241523" },
  },
} satisfies Record<string, Record<Mode, Palette>>;
export type PaletteId = keyof typeof PALETTES | "custom";
export interface Custom {
  accent: string;
  light: string; // background
  dark: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v: unknown): v is string => typeof v === "string" && HEX.test(v);
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export function mix(a: string, b: string, amount: number): string {
  const y = rgb(b);
  return "#" + rgb(a).map((v, i) => Math.round(v + (y[i] - v) * amount).toString(16).padStart(2, "0")).join("").toUpperCase();
}
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
// Moves a colour towards black or white until it reads (WCAG AA) on every surface.
function readable(color: string, surfaces: string[], pole: string): string {
  for (let i = 0; i <= 50; i++) {
    const c = mix(color, pole, i / 50);
    if (surfaces.every((s) => contrast(c, s) >= 4.5)) return c;
  }
  return pole;
}
const inkOn = (fill: string) => (contrast(fill, "#FFFFFF") >= 4.5 ? "#FFFFFF" : "#000000");

// A button has to stand out from the page (3:1), also with a very dark or very light accent.
function standOut(color: string, sheet: string, dark: boolean): string {
  let fill = color;
  for (let i = 1; i <= 50 && contrast(fill, sheet) < 3; i++) fill = mix(color, dark ? "#FFFFFF" : "#000000", i / 50);
  return fill;
}
// An own accent on a built-in theme. These are fills and rings (3:1); as text it is --t-act, see themeVars.
function withAccent(p: Palette, own: string, mode: Mode): Palette {
  const fill = standOut(own, p.sheet, mode === "dark");
  const on = inkOn(fill);
  // Only where your own bubble is the accent itself; elsewhere it is a tint of the theme.
  return { ...p, accent: fill, on, send: fill, sendInk: on, ...(p.me === p.accent && { me: fill, meInk: on }) };
}

// A whole palette out of two colours. A background that does not fit the mode is pulled towards white or black.
export function customPalette(c: Custom, mode: Mode): Palette {
  const dark = mode === "dark";
  let sheet = c[mode];
  for (let i = 0; i < 50 && (dark ? lum(sheet) > 0.04 : lum(sheet) < 0.75); i++) sheet = mix(sheet, dark ? "#000000" : "#FFFFFF", 0.1);
  const tint = (n: number) => mix(sheet, c.accent, n);
  const ink = mix(dark ? "#FFFFFF" : "#000000", c.accent, 0.12);
  const fill = standOut(c.accent, sheet, dark);
  const on = inkOn(fill);
  const me = tint(dark ? 0.28 : 0.16);
  return {
    sheet, frame: tint(0.08), hover: tint(0.12), input: tint(dark ? 0.36 : 0.3), pop: mix(sheet, "#FFFFFF", dark ? 0.06 : 0.6), soft: tint(0.05), sel: tint(0.18), track: tint(0.14), line: tint(dark ? 0.22 : 0.15),
    ink, muted: mix(ink, sheet, 0.4), accent: fill, on, me, meInk: ink, send: fill, sendInk: on,
  };
}
/** own is the accent the owner picked over the theme's; without it the theme stays exactly as it is. */
export function paletteFor(id: PaletteId, custom: Custom, mode: Mode, own?: string | null): Palette {
  if (id === "custom") return customPalette(own ? { ...custom, accent: own } : custom, mode);
  return own ? withAccent(PALETTES[id][mode], own, mode) : PALETTES[id][mode];
}

export interface UiPrefs {
  theme: Mode | "auto";
  palette: PaletteId;
  custom: Custom;
  accentHex: string | null; // over the theme's accent; null follows the theme
  contrast: number; // 100 to 150
  size: "s" | "m" | "l";
  motion: boolean;
  bg: string; // background of a chat: an id from backdrop.ts or an own #rrggbb
  bgMotion: boolean;
}
export const DEFAULT_UI: UiPrefs = { theme: "light", palette: "classic", custom: { accent: "#0B7A75", light: "#F7FAF9", dark: "#14201F" }, accentHex: null, contrast: 100, size: "m", motion: true, bg: "blue", bgMotion: true };

/** The saved prefs, with anything invalid back to its default. oldColors: the list an earlier numeric `accent` pointed into. */
export function parsePrefs(raw: string | null, oldColors: readonly string[]): UiPrefs {
  try {
    const p = JSON.parse(raw || "{}");
    const old = typeof p.accent === "number" && p.accent > 0 ? oldColors[p.accent] : null; // an accent picked before the themes existed
    const hex = (v: unknown, d: string) => (isHex(v) ? v : d);
    const c = DEFAULT_UI.custom;
    return {
      theme: ["light", "dark", "auto"].includes(p.theme) ? p.theme : "light",
      palette: p.palette === "custom" || Object.hasOwn(PALETTES, p.palette) ? p.palette : old ? "custom" : "classic",
      custom: old ? { accent: old, light: "#FFFFFF", dark: "#1A1E25" } : { accent: hex(p.custom?.accent, c.accent), light: hex(p.custom?.light, c.light), dark: hex(p.custom?.dark, c.dark) },
      accentHex: isHex(p.accentHex) ? p.accentHex : null,
      contrast: p.contrast >= 100 && p.contrast <= 150 ? p.contrast : 100,
      size: ["s", "m", "l"].includes(p.size) ? p.size : "m",
      motion: p.motion !== false,
      bg: cleanBackdrop(p.bg),
      bgMotion: p.bgMotion !== false,
    };
  } catch {
    return DEFAULT_UI;
  }
}

// The status text colours of T3 Code. The same in every theme, so red always means danger.
const STATUS: Record<Mode, Record<string, string>> = {
  light: { info: "#1447E6", success: "#007A55", warning: "#BB4D00", danger: "#C10007" },
  dark: { info: "#51A2FF", success: "#00D492", warning: "#FFB900", danger: "#FF6467" },
};
// The CSS variables for <html>. Every text colour is corrected here, so no theme or picked colour can drop below AA.
export function themeVars(p: Palette, mode: Mode, boost = 100, own = false): Record<string, string> {
  const pole = mode === "dark" ? "#FFFFFF" : "#000000";
  const b = (boost - 100) / 100;
  const walls = [p.sheet, p.frame, p.pop, p.soft, p.sel, p.hover];
  const paper = [p.sheet, p.pop, p.soft];
  const away = (on: string) => (lum(on) > 0.5 ? "#000000" : "#FFFFFF");
  const accent = readable(p.accent, [p.on], away(p.on));
  const out: Record<string, string> = {
    ...p,
    ink: readable(mix(p.ink, pole, b), walls, pole),
    muted: readable(mix(p.muted, pole, b), [...walls, p.track], pole),
    line: mix(p.line, pole, b / 2),
    input: mix(p.input, pole, b / 2),
    accent,
    me: readable(p.me, [p.meInk], away(p.meInk)),
    send: readable(p.send, [p.sendInk], away(p.sendInk)),
    // A picked colour can be anything, so its text shade is checked on every surface and on --accent-soft.
    act: readable(accent, own ? [...walls, mix(p.sheet, accent, 0.14)] : paper, pole),
  };
  // Five steps per status: two tints of the page to paint on, and three that read as text on all of them.
  for (const [k, c] of Object.entries(STATUS[mode])) {
    const lightest = mix(p.sheet, c, mode === "dark" ? 0.16 : 0.08);
    const text = readable(c, [...walls, lightest], pole); // also on a selected or hovered row
    Object.assign(out, { [`${k}Lightest`]: lightest, [`${k}Lighter`]: mix(p.sheet, c, 0.32), [k]: text, [`${k}Darker`]: mix(text, pole, 0.2), [`${k}Darkest`]: mix(text, pole, 0.45) });
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [`--t-${k}`, v]));
}
