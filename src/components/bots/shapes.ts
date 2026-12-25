// Shapes, colours and names for the bots. Data only, no React.
import { mark } from "../../lib/i18n.ts";
export type BotStyle = 'glass' | 'fur';
export type GlassShape = 'block' | 'ball' | 'bean' | 'pebble' | 'hill' | 'pear' | 'cat' | 'ghost' | 'cloud';
export type FurShape = 'block' | 'fluff' | 'bean' | 'pebble' | 'hill' | 'splash' | 'dog' | 'cat' | 'ghost';
export type BotColor = 'green' | 'orange' | 'purple' | 'blue' | 'yellow' | 'pink';
export type BotEyes = 'long' | 'round' | 'small' | 'big' | 'sleepy' | 'smile' | 'tilted' | 'line';
export type BotState = 'rest' | 'look' | 'working' | 'surprised' | 'happy' | 'asleep' | 'question' | 'access';
type Palette = [top: string, middle: string, bottom: string, light: string, deep: string];
export type FurOptions = { len?: number; light?: number[][]; tone?: number; wild?: number };
export type FurPart = [path: string, options: FurOptions];

// What a saved bot looks like. color and color2: a name from COLORS, or "#rrggbb".
export type BotLook = { style: BotStyle; shape: string; color: string; color2?: string; eyes: BotEyes; hands: boolean };

export const SHAPE_NAMES: { glass: Record<GlassShape, string>; fur: Record<FurShape, string> } = {
  glass: { block: mark('Block'), ball: mark('Ball'), bean: mark('Bean'), pebble: mark('Pebble'), hill: mark('Hill'), pear: mark('Pear'), cat: mark('Cat'), ghost: mark('Ghost'), cloud: mark('Cloud') },
  fur: { block: mark('Block'), fluff: mark('Fluff'), bean: mark('Bean'), pebble: mark('Pebble'), hill: mark('Hill'), splash: mark('Splash'), dog: mark('Dog'), cat: mark('Cat'), ghost: mark('Ghost') },
};
export const COLOR_NAMES: Record<BotColor, string> = { green: mark('Green'), orange: mark('Orange'), purple: mark('Purple'), blue: mark('Blue'), yellow: mark('Yellow'), pink: mark('Pink') };
export const EYE_NAMES: Record<BotEyes, string> = { long: mark('Long'), round: mark('Round'), small: mark('Small'), big: mark('Big'), sleepy: mark('Sleepy'), smile: mark('Smiling'), tilted: mark('Tilted'), line: mark('Calm') };

// Bots saved before the bot maker: shape 0 block, 1 ball, 2 egg and colour 0 to 5. The egg is gone, so it becomes a bean.
export const fromNumbers = (shape: number, color: number): BotLook => ({
  style: 'fur',
  shape: (['block', 'fluff', 'bean'] as const)[shape] ?? 'block',
  color: (Object.keys(COLOR_NAMES) as BotColor[])[color] ?? 'green',
  eyes: 'long',
  hands: true,
});
// A preset name or "#rrggbb" (lowercased); anything else is null.
const cleanColor = (v: unknown): string | null =>
  typeof v !== 'string' ? null : Object.hasOwn(COLOR_NAMES, v) ? v : /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
// Use this on anything that comes from a file or a request.
export function cleanLook(v: unknown): BotLook {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<Record<keyof BotLook, unknown>>) : {};
  const style: BotStyle = o.style === 'fur' ? 'fur' : 'glass';
  const has = (m: object, k: unknown): k is string => typeof k === 'string' && Object.hasOwn(m, k);
  const color2 = cleanColor(o.color2);
  return {
    style,
    shape: has(SHAPE_NAMES[style], o.shape) ? o.shape : 'block',
    color: cleanColor(o.color) ?? 'green',
    ...(color2 ? { color2 } : {}),
    eyes: has(EYE_NAMES, o.eyes) ? (o.eyes as BotEyes) : 'long',
    hands: style === 'fur' && o.hands !== false, // paws belong to fur: on, unless the owner turned them off
  };
}

// Path helpers, all in a 100 x 100 box. The ground is at y = 95.
const f1 = (v: number) => +v.toFixed(1);
const el = (cx: number, cy: number, rx: number, ry = rx, rot = 0) => { const t = rot * Math.PI / 180, x = rx * Math.cos(t), y = rx * Math.sin(t); return `M${f1(cx - x)} ${f1(cy - y)}A${rx} ${ry} ${rot} 1 1 ${f1(cx + x)} ${f1(cy + y)}A${rx} ${ry} ${rot} 1 1 ${f1(cx - x)} ${f1(cy - y)}Z`; };
const sq = (cx: number, cy: number, rx: number, ry: number, k = 0.8) => `M${cx} ${cy - ry}C${f1(cx + k * rx)} ${cy - ry} ${cx + rx} ${f1(cy - k * ry)} ${cx + rx} ${cy}S${f1(cx + k * rx)} ${cy + ry} ${cx} ${cy + ry}S${cx - rx} ${f1(cy + k * ry)} ${cx - rx} ${cy}S${f1(cx - k * rx)} ${cy - ry} ${cx} ${cy - ry}Z`;
// Blobs: soft outlines that lean, spread or bulge. Shared by both styles.
const BEAN = 'M36 11C56 3 77 14 80 34C82 47 93 54 92 71C91 87 74 93 53 93C29 93 11 85 10 65C9 51 17 44 17 31C17 20 25 15 36 11Z';
const PEBBLE = 'M60 27C84 26 98 41 97 63C96 83 78 93 50 93C21 93 3 84 3 66C3 45 32 28 60 27Z';
const HILL = 'M50 14C76 14 90 42 95 68C98 84 90 93 74 93L26 93C10 93 2 84 5 68C10 42 24 14 50 14Z';
const PEAR = 'M50 7C67 7 77 17 76 31C75 41 80 45 86 52C101 70 88 93 50 93C12 93-1 70 14 52C20 45 25 41 24 31C23 17 33 7 50 7Z';
const SPLASH = 'M50.0 7.6C53.2 8.5 56.5 10.3 59.1 12.1 61.8 14.0 64.0 16.6 66.0 18.8 67.9 21.1 69.3 23.5 70.9 25.6 72.4 27.7 73.7 29.6 75.2 31.5 76.8 33.3 78.6 34.9 80.4 36.8 82.2 38.7 84.4 40.6 86.2 43.0 88.0 45.3 90.0 48.1 91.2 51.0 92.3 53.9 93.2 57.4 93.2 60.6 93.2 63.8 92.4 67.3 91.0 70.2 89.6 73.1 87.2 75.8 84.7 77.9 82.3 80.0 79.1 81.6 76.1 82.7 73.1 83.9 69.9 84.5 66.9 85.0 63.9 85.6 61.0 85.7 58.2 85.9 55.4 86.2 52.8 86.4 50.0 86.5 47.2 86.7 44.5 86.9 41.6 86.8 38.7 86.7 35.6 86.6 32.7 85.8 29.8 85.1 26.7 84.0 24.2 82.4 21.6 80.8 19.2 78.7 17.4 76.3 15.6 73.9 14.3 70.9 13.5 68.1 12.7 65.2 12.6 62.1 12.7 59.3 12.7 56.4 13.3 53.7 13.8 51.0 14.3 48.3 14.9 45.9 15.5 43.4 16.0 40.8 16.5 38.3 17.1 35.6 17.7 32.9 18.2 30.1 19.3 27.2 20.3 24.4 21.5 21.2 23.3 18.5 25.2 15.9 27.5 13.1 30.2 11.2 33.0 9.3 36.4 7.8 39.7 7.2 43.0 6.6 46.8 6.8 50.0 7.6Z';
const GHOST = 'M50 8C75 8 88 26 88 49L88 81C88 90 82 94 75.500 94C69 94 66 90 62.500 90C59 90 56 94 50 94C44 94 41 90 37.500 90C34 90 31 94 24.500 94C18 94 12 90 12 81L12 49C12 26 25 8 50 8Z';
const EARL = 'M16 44C12 28 13 14 17 9C20 5 24 7 28 11L46 27Z', EARR = 'M84 44C88 28 87 14 83 9C80 5 76 7 72 11L54 27Z';
const feet = (y = 91, dx = 15, rx = 10) => [el(50 - dx, y, rx, 6), el(50 + dx, y, rx, 6)];

// Calm shapes: one clean body with at most ears or feet. back: parts behind the body. face: eye height.
export const GLASS: Record<GlassShape, { back: string[]; d: string; face: number }> = {
  block: { back: feet(), d: sq(50, 50, 40, 40, 0.84), face: 47 },
  ball: { back: feet(91, 14, 10), d: el(50, 50, 40), face: 47 },
  bean: { back: [], d: BEAN, face: 50 },
  pebble: { back: [], d: PEBBLE, face: 58 },
  hill: { back: [], d: HILL, face: 54 },
  pear: { back: [], d: PEAR, face: 58 },
  cat: { back: [EARL, EARR], d: sq(50, 57, 40, 37, 0.7), face: 54 },
  ghost: { back: [], d: GHOST, face: 44 },
  cloud: { back: [], d: 'M27 91C12 91 3 81 3 69C3 58 10 50 20 48C19 29 32 15 50 15S81 29 80 48C90 50 97 58 97 69C97 81 88 91 73 91Z', face: 56 },
};
// Fur parts: [path, options]. len: hair length. light: soft patches [cx, cy, rx, ry, amount]. wild: looser hair.
const ear = (cx: number, cy: number, rx: number, ry: number, rot = 0): FurPart => [el(cx, cy, rx, ry, rot), { len: 0.7, light: [[cx, cy + 2, rx * 0.6, ry * 0.6, 0.25]] }];
const fl = (y: number, dx: number, rx: number) => feet(y, dx, rx).map((d): FurPart => [d, { len: 0.6 }]);
export const FUR: Record<FurShape, { parts: FurPart[]; face: number }> = {
  block: { parts: [...fl(91, 17, 11), [sq(50, 50, 39, 39, 0.86), {}]], face: 47 },
  fluff: { parts: [...fl(92, 14, 10), [el(50, 51, 38), { len: 1.7, wild: 1 }]], face: 48 },
  bean: { parts: [[BEAN, {}]], face: 50 },
  pebble: { parts: [[PEBBLE, {}]], face: 58 },
  hill: { parts: [[HILL, {}]], face: 54 },
  splash: { parts: [[SPLASH, {}]], face: 50 },
  dog: { parts: [ear(21, 22, 12, 12), ear(79, 22, 12, 12), [sq(50, 56, 39, 37, 0.7), {}]], face: 52 },
  cat: { parts: [[EARL, { len: 0.7, light: [[24, 22, 6, 9, 0.28]] }], [EARR, { len: 0.7, light: [[76, 22, 6, 9, 0.28]] }], [sq(50, 57, 39, 36, 0.7), {}]], face: 54 },
  ghost: { parts: [[GHOST, { len: 0.8 }]], face: 44 },
};
// [top, middle, bottom, light, deep]
export const COLORS: Record<BotColor, Palette> = {
  green: ['#4fd9aa', '#10b080', '#04594f', '#8df5c4', '#058a9a'],
  orange: ['#ffa44e', '#ff6a3d', '#d2235f', '#ffcf7c', '#ff2f8e'],
  purple: ['#a58bff', '#6a48ff', '#2f16c0', '#8fc0ff', '#c03cff'],
  blue: ['#86a4ff', '#4a5cff', '#2417c8', '#8fd6ff', '#6a35ff'],
  yellow: ['#ffc93d', '#f09a00', '#b34a00', '#ffe07a', '#ff6a1a'],
  pink: ['#ff92cb', '#ee4299', '#a01070', '#ffc0ea', '#b83cff'],
};
// Width and height of the open eye.
export const EYES: Record<BotEyes, [number, number]> = { long: [10, 21], round: [13, 14], small: [7, 13], big: [16, 20], sleepy: [17, 11], smile: [13, 8], tilted: [11, 18], line: [14, 5] };

export const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const mix = (a: string, b: string, t: number) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
function hue(h: string, deg: number) {
  const [r, g, b] = hex(h).map((v) => v / 255), M = Math.max(r, g, b), m = Math.min(r, g, b), d = M - m;
  if (!d) return h;
  const l = (M + m) / 2, s = d / (1 - Math.abs(2 * l - 1));
  let H = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4;
  H = (((H * 60 + deg) % 360) + 360) % 360;
  const f = (n: number) => { const k = (n + H / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return '#' + f(0) + f(8) + f(4);
}
export const lum = (h: string) => hex(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
// Darkens until white eyes stay visible.
function dark(c: string) {
  while (lum(c) > 0.42) c = mix(c, '#000000', 0.08);
  return c;
}
// Any own colour: "#rrggbb" becomes a full palette. A second, different colour takes over the bottom and the deep tone.
export function palette(color: string, color2?: string): Palette {
  const second = cleanColor(color2);
  if (second && second !== color.toLowerCase()) {
    const [a1, b1, , l1] = palette(color), [, b2, c2, , k2] = palette(second);
    return [dark(a1), dark(mix(b1, b2, 0.35)), c2, l1, k2];
  }
  if (color in COLORS) return COLORS[color as BotColor];
  if (!/^#[0-9a-f]{6}$/i.test(color)) return COLORS.green;
  const c = dark(color);
  return [mix(c, '#ffffff', 0.3), c, mix(hue(c, 18), '#08062e', 0.45), mix(hue(c, -18), '#ffffff', 0.5), hue(c, 28)];
}

