// The maths and the saved shape of the canvas of a Code project.
export interface CanvasData { pos: Record<string, [number, number]>; links: [string, string][] }
export interface View { x: number; y: number; z: number }

export const CARD = { w: 220, h: 88 };
export const ZOOM = { min: 0.1, max: 2.5 };
const MAX_ITEMS = 1000;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// Zoom so that the point under (px, py) stays where it is.
export function zoomAt(v: View, factor: number, px: number, py: number): View {
  const z = clamp(v.z * factor, ZOOM.min, ZOOM.max);
  const k = z / v.z;
  return { z, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

export function fit(points: [number, number][], w: number, h: number, pad = 48): View {
  if (!points.length) return { x: w / 2, y: h / 2, z: 1 };
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [bw, bh] = [Math.max(...xs) + CARD.w - left, Math.max(...ys) + CARD.h - top];
  const z = clamp(Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh), ZOOM.min, 1);
  return { z, x: (w - bw * z) / 2 - left * z, y: (h - bh * z) / 2 - top * z };
}

export const visible = ([x, y]: [number, number], v: View, w: number, h: number, margin = 200) =>
  (x + CARD.w) * v.z + v.x > -margin && x * v.z + v.x < w + margin && (y + CARD.h) * v.z + v.y > -margin && y * v.z + v.y < h + margin;

const same = (a: [string, string], x: string, y: string) => (a[0] === x && a[1] === y) || (a[0] === y && a[1] === x);

// The pan and zoom a window left behind: fitting again would put a moved card back in the middle.
export function readView(raw: string | null): View | null {
  try {
    const v = JSON.parse(raw ?? "null") as View | null;
    return v && [v.x, v.y, v.z].every(Number.isFinite) ? { x: v.x, y: v.y, z: clamp(v.z, ZOOM.min, ZOOM.max) } : null;
  } catch {
    return null;
  }
}

// Connecting two cards that are already connected removes the line.
export const toggleLink = (links: [string, string][], a: string, b: string): [string, string][] =>
  a === b ? links : links.some((l) => same(l, a, b)) ? links.filter((l) => !same(l, a, b)) : [...links, [a, b]];

// What comes from the browser or the state file: only finite positions and links between two different cards.
export function cleanCanvas(raw: unknown): CanvasData {
  const r = (raw ?? {}) as { pos?: unknown; links?: unknown };
  const id = (s: unknown): s is string => typeof s === "string" && /^[ti]:[\w.-]{1,100}$/.test(s);
  const pos: CanvasData["pos"] = {};
  for (const [k, p] of Object.entries(r.pos && typeof r.pos === "object" ? r.pos : {}).slice(0, MAX_ITEMS)) {
    if (id(k) && Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) pos[k] = [clamp(Math.round(p[0]), -1e6, 1e6), clamp(Math.round(p[1]), -1e6, 1e6)];
  }
  let links: CanvasData["links"] = [];
  for (const l of Array.isArray(r.links) ? r.links.slice(0, MAX_ITEMS) : []) {
    if (Array.isArray(l) && id(l[0]) && id(l[1]) && !links.some((x) => same(x, l[0], l[1]))) links = toggleLink(links, l[0], l[1]);
  }
  return { pos, links };
}
