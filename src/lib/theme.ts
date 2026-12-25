// OpenHarness themes: one source of truth for every color, so a test can prove contrast (>= 4.5:1) per theme.
// No imports: node --test loads this file directly, and the boot script in layout.tsx reads the stored result.

export type ThemeId = "airy" | "slate" | "custom";
export type Pattern = "clouds" | "glow" | "none";
export interface CustomTheme {
  accent: string; // #rrggbb
  bg: string; // #rrggbb
  pattern: Pattern;
}
export interface ThemePref {
  id: ThemeId;
  custom: CustomTheme;
}
export type Vars = Record<string, string>;

export const THEME_STORAGE = "oh-theme"; // ThemePref
export const THEME_VARS_STORAGE = "oh-theme-vars"; // the computed vars, applied before first paint
export const DEFAULT_PREF: ThemePref = { id: "airy", custom: { accent: "#C2683F", bg: "#F3EEE6", pattern: "glow" } };

export const THEMES: { id: ThemeId; name: string; note: string }[] = [
  { id: "airy", name: "Airy Cloud", note: "Soft daylight, a calm sky" },
  { id: "slate", name: "Obsidian Dark", note: "Deep black and graphite" },
  { id: "custom", name: "Custom", note: "Your accent, your background" },
];

const AIRY: Vars = {
  "color-scheme": "light",
  "--bg": "#F7F8FA",
  "--sky": "#EEF3FA", // top of the daylight gradient; text must stay readable on it too
  "--cloud": "rgba(255, 255, 255, 0.95)", // the cloud layers; white only adds contrast for dark text
  "--bg-side": "#F2F3F6",
  "--bg-inset": "#ECEEF2",
  "--surface": "#FFFFFF",
  "--surface-2": "#F0F1F4",
  "--surface-3": "#E5E7EC",
  "--line": "#E5E7EC",
  "--line-strong": "#D3D6DD",
  "--ink": "#18181A",
  "--ink-body": "#28292B",
  "--ink-2": "#5F636A",
  "--ink-3": "#62666D",
  "--accent": "#2F6FDB",
  "--accent-ink": "#2560C4",
  "--accent-hover": "#1F55B0",
  "--accent-soft": "#E6EEFC",
  "--on-accent": "#FFFFFF",
  "--success": "#33704A",
  "--success-soft": "#DCEEE2",
  "--danger": "#A23F39",
  "--warning": "#7A5C14",
  "--info": "#2560C4",
  "--soul": "#AA303A",
  "--soul-deep": "#5D141C",
  "--memory": "#30379F",
  "--memory-deep": "#1E2370",
  "--heartbeat": "#8E6B30",
  "--heartbeat-deep": "#634A20",
  "--id-shine": "rgba(255, 255, 255, 0.42)",
  "--glow-1": "#BFD6F6",
  "--glow-2": "#4591F7",
  "--glow-3": "#D9E2F0",
  "--glow-hi": "rgba(255, 255, 255, 0.95)",
  "--scrim": "rgba(29, 29, 33, 0.32)",
  "--shadow-color": "rgba(29, 29, 33, 0.10)",
  "--shadow-soft": "0 1px 0 rgba(21, 32, 43, 0.04), 0 12px 32px -18px rgba(21, 32, 43, 0.28)",
  "--pattern": "clouds",
};

const SLATE: Vars = {
  "color-scheme": "dark",
  "--bg": "#181819",
  "--sky": "#181819",
  "--cloud": "rgba(255, 255, 255, 0.05)",
  "--bg-side": "#1B1B1C",
  "--bg-inset": "#111112",
  "--surface": "#1F1F20",
  "--surface-2": "#262627",
  "--surface-3": "#323232",
  "--line": "#2B2B2D",
  "--line-strong": "#343436",
  "--ink": "#FFFFFF",
  "--ink-body": "#E8E8EA",
  "--ink-2": "#93969B",
  "--ink-3": "#8E9196",
  "--accent": "#4591F7",
  "--accent-ink": "#6AA6F8",
  "--accent-hover": "#3172E0",
  "--accent-soft": "#1C2A40",
  "--on-accent": "#111112",
  "--success": "#86BB91",
  "--success-soft": "#1B2A1F",
  "--danger": "#E38D83",
  "--warning": "#D9B46A",
  "--info": "#6AA6F8",
  "--soul": "#AA303A",
  "--soul-deep": "#5D141C",
  "--memory": "#30379F",
  "--memory-deep": "#1E2370",
  "--heartbeat": "#7E5F2B",
  "--heartbeat-deep": "#4A3818",
  "--id-shine": "rgba(255, 228, 200, 0.22)",
  "--glow-1": "#78B2D4",
  "--glow-2": "#4591F7",
  "--glow-3": "#30379F",
  "--glow-hi": "rgba(255, 240, 222, 0.8)",
  "--scrim": "rgba(0, 0, 0, 0.6)",
  "--shadow-color": "rgba(0, 0, 0, 0.55)",
  "--shadow-soft": "0 1px 0 rgba(0, 0, 0, 0.2), 0 14px 36px -18px rgba(0, 0, 0, 0.75)",
  "--pattern": "none",
};

// --- color math (sRGB, WCAG 2.x) ---
const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v: unknown): v is string => typeof v === "string" && HEX.test(v);
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
export const mix = (a: string, b: string, t: number) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));
export function luminance(h: string): number {
  const [r, g, b] = rgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// Move `fg` toward `to` in small steps until it reaches `min` against every background.
function ensure(fg: string, bgs: string[], to: string, min = 4.6): string {
  let c = fg;
  for (let i = 0; i < 40 && bgs.some((b) => contrast(c, b) < min); i++) c = mix(c, to, 0.08);
  return c;
}

// Semantic scales from one hue per state. "lightest" is the step closest to the background and "darkest" the one
// closest to the ink, so in a dark theme the soft steps are dark tints. The plain name is an alias of -default.
export const STATES = ["--info", "--success", "--warning", "--danger"];
function semantic(hues: Vars, bg: string, bgs: string[], inkTo: string): Vars {
  const v: Vars = {};
  for (const k of STATES) {
    const lightest = mix(bg, hues[k], 0.1);
    const base = ensure(hues[k], [...bgs, lightest], inkTo);
    v[`${k}-lightest`] = lightest;
    v[`${k}-lighter`] = mix(bg, hues[k], 0.2);
    v[k] = v[`${k}-default`] = base;
    v[`${k}-darker`] = mix(base, inkTo, 0.2);
    v[`${k}-darkest`] = mix(base, inkTo, 0.4);
  }
  return v;
}
const TEXT_BGS = ["--bg", "--bg-side", "--surface", "--surface-2", "--sky"];
Object.assign(AIRY, semantic(AIRY, AIRY["--bg"], TEXT_BGS.map((b) => AIRY[b]), "#000000"));
Object.assign(SLATE, semantic(SLATE, SLATE["--bg"], TEXT_BGS.map((b) => SLATE[b]), "#FFFFFF"));

export function customVars(c: CustomTheme): Vars {
  const bgIn = isHex(c.bg) ? c.bg.toUpperCase() : DEFAULT_PREF.custom.bg;
  const accentIn = isHex(c.accent) ? c.accent.toUpperCase() : DEFAULT_PREF.custom.accent;
  const light = luminance(bgIn) > 0.3;
  const base = light ? AIRY : SLATE;
  const inkTo = light ? "#000000" : "#FFFFFF";
  // A mid-tone background leaves no room for readable text: push it lighter or darker until it does.
  const bg = ensure(bgIn, [inkTo], light ? "#FFFFFF" : "#000000", 9);
  const surface = light ? mix(bg, "#FFFFFF", 0.75) : mix(bg, "#FFFFFF", 0.05);
  const surface2 = mix(bg, light ? "#000000" : "#FFFFFF", light ? 0.04 : 0.09);
  const bgSide = mix(bg, light ? "#000000" : "#FFFFFF", light ? 0.02 : 0.03);
  // The background pattern lightens or darkens the bg a little: check against those edges too.
  const bgs = [bg, bgSide, surface, surface2, mix(bg, "#FFFFFF", 0.1), mix(bg, "#000000", 0.1)];
  const accentSoft = mix(bg, accentIn, light ? 0.14 : 0.2); // user bubbles and pending badges
  const accent = ensure(accentIn, [...bgs, accentSoft], inkTo);
  const onAccent = contrast("#FFFFFF", accent) >= contrast("#111111", accent) ? "#FFFFFF" : "#111111";
  const v: Vars = {
    ...base,
    ...semantic(base, bg, [...bgs, accentSoft], inkTo),
    "--bg": bg,
    "--sky": bg, // every theme sets --sky, so switching never leaves the Airy sky behind
    // On a dark background white clouds would sit behind light text: keep them a faint haze (<= 10% white).
    "--cloud": light ? "rgba(255, 255, 255, 0.95)" : "rgba(255, 255, 255, 0.06)",
    "--bg-side": bgSide,
    "--bg-inset": mix(bg, inkTo, light ? 0.06 : 0.04),
    "--surface": surface,
    "--surface-2": surface2,
    "--surface-3": mix(bg, inkTo, light ? 0.1 : 0.14),
    "--line": mix(bg, inkTo, light ? 0.09 : 0.1),
    "--line-strong": mix(bg, inkTo, light ? 0.17 : 0.18),
    "--accent": accent,
    "--accent-ink": accent,
    "--accent-hover": mix(accent, inkTo, 0.14),
    "--accent-soft": accentSoft,
    "--on-accent": onAccent,
    "--glow-1": mix(accent, "#FFFFFF", 0.45),
    "--glow-2": accent,
    "--pattern": c.pattern,
  };
  for (const k of ["--ink", "--ink-body", "--ink-2", "--ink-3"]) v[k] = ensure(base[k], [...bgs, accentSoft], inkTo);
  return v;
}

export function themeVars(p: ThemePref): Vars {
  if (p.id === "slate") return SLATE;
  if (p.id === "custom") return customVars(p.custom);
  return AIRY;
}

// Text color on background, as used in the UI. Each pair must reach 4.5:1.
export function contrastFailures(v: Vars): string[] {
  const texts = ["--ink", "--ink-body", "--ink-2", "--ink-3", "--accent-ink", ...STATES.flatMap((s) => [s, `${s}-default`, `${s}-darker`, `${s}-darkest`])];
  const pairs: [string, string][] = [
    ...texts.flatMap((t) => TEXT_BGS.map((b) => [t, b] as [string, string])),
    ["--on-accent", "--accent-ink"],
    ["--ink", "--accent-soft"],
    ["--accent-ink", "--accent-soft"],
    ...STATES.flatMap((s) => [...["default", "darker", "darkest"].map((d) => [`${s}-${d}`, `${s}-lightest`] as [string, string]), [`${s}-darkest`, `${s}-lighter`] as [string, string]]),
  ];
  return pairs.filter(([t, b]) => contrast(v[t], v[b]) < 4.5).map(([t, b]) => `${t} on ${b}: ${contrast(v[t], v[b]).toFixed(2)}`);
}

export function readPref(raw: string | null): ThemePref {
  try {
    const p = JSON.parse(raw || "null");
    if (!p || !THEMES.some((t) => t.id === p.id)) return DEFAULT_PREF;
    const c = p.custom || {};
    return {
      id: p.id,
      custom: {
        accent: isHex(c.accent) ? c.accent : DEFAULT_PREF.custom.accent,
        bg: isHex(c.bg) ? c.bg : DEFAULT_PREF.custom.bg,
        pattern: ["clouds", "glow", "none"].includes(c.pattern) ? c.pattern : DEFAULT_PREF.custom.pattern,
      },
    };
  } catch {
    return DEFAULT_PREF;
  }
}

// Browser only. Stores the computed vars so the boot script can apply them before React loads.
export function applyTheme(p: ThemePref) {
  const v = themeVars(p);
  const root = document.documentElement;
  for (const [k, val] of Object.entries(v)) if (k.startsWith("--")) root.style.setProperty(k, val);
  root.style.colorScheme = v["color-scheme"];
  root.dataset.pattern = v["--pattern"];
  root.dataset.theme = p.id;
  try {
    localStorage.setItem(THEME_STORAGE, JSON.stringify(p));
    localStorage.setItem(THEME_VARS_STORAGE, JSON.stringify(v));
  } catch {}
}

// Inline in <head>: same effect as applyTheme, from the stored vars, without importing anything.
export const THEME_BOOT = `try{var v=JSON.parse(localStorage.getItem("${THEME_VARS_STORAGE}")||"null")||${JSON.stringify(AIRY)};if(v){var r=document.documentElement;for(var k in v)if(k.indexOf("--")===0)r.style.setProperty(k,v[k]);r.style.colorScheme=v["color-scheme"];r.dataset.pattern=v["--pattern"];}}catch(e){}`;
