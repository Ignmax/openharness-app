// Colour maths of the colour picker, from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc., see ASSETS_PROVENANCE.md).
export interface Hsv {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}
export const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const fromRgb = (rgb: number[]) => `#${rgb.map((n) => Math.max(0, Math.min(255, Math.round(n) || 0)).toString(16).padStart(2, "0")).join("")}`;

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = toRgb(hex).map((n) => n / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max === 0 ? 0 : d / max, v: max };
}
export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return fromRgb([f(5), f(3), f(1)]);
}
// "abc", "#ABCDEF" -> "#aabbcc"; anything else: null
export function parseHex(raw: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim());
  if (!m) return null;
  return `#${(m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toLowerCase()}`;
}
