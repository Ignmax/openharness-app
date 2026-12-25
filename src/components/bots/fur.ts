// Draws fur once on a normal 2D canvas (no WebGL) and returns a picture. Browser only.
// The six standard colours are files in /assets/bots/fur, so this only runs for an own colour.
import { FUR, hex, mix, palette, type FurOptions, type FurPart, type FurShape } from './shapes';

let filterOk: boolean | null = null;
function canBlur() {
  if (filterOk !== null) return filterOk;
  const c = document.createElement('canvas'); c.width = c.height = 9;
  const g = c.getContext('2d');
  if (!g || !('filter' in g)) return (filterOk = false);
  g.filter = 'blur(2px)'; g.fillStyle = '#fff'; g.fillRect(4, 4, 1, 1);
  return (filterOk = g.getImageData(2, 4, 1, 1).data[3] > 0);
}
// Separable box blur fallback for WebKit versions without CanvasRenderingContext2D.filter.
function blurAlpha(src: Uint8ClampedArray, P: number, rad: number) {
  const a = new Float32Array(P * P), b = new Float32Array(P * P);
  for (let i = 0; i < P * P; i++) a[i] = src[i * 4 + 3];
  const R = Math.max(1, Math.round(rad)), W = R * 2 + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < P; y++) {
      const row = y * P;
      let sum = a[row] * (R + 1);
      for (let x = 1; x <= R; x++) sum += a[row + Math.min(P - 1, x)];
      for (let x = 0; x < P; x++) {
        b[row + x] = sum / W;
        sum += a[row + Math.min(P - 1, x + R + 1)] - a[row + Math.max(0, x - R)];
      }
    }
    for (let x = 0; x < P; x++) {
      let sum = b[x] * (R + 1);
      for (let y = 1; y <= R; y++) sum += b[Math.min(P - 1, y) * P + x];
      for (let y = 0; y < P; y++) {
        a[y * P + x] = sum / W;
        sum += b[Math.min(P - 1, y + R + 1) * P + x] - b[Math.max(0, y - R) * P + x];
      }
    }
  }
  const out = new Uint8ClampedArray(P * P * 4);
  for (let i = 0; i < P * P; i++) out[i * 4 + 3] = a[i];
  return out;
}

function furPart(g: CanvasRenderingContext2D, P: number, d: string, stops: string[], { len = 1, light = [], tone = 0, wild = 0 }: FurOptions) {
  const S = P / 120, off = 10, mk = () => { const c = document.createElement('canvas'); c.width = c.height = P; return c.getContext('2d', { willReadFrequently: true })!; };
  const path = new Path2D(d), m = mk(), draw = (c: CanvasRenderingContext2D) => { c.setTransform(S, 0, 0, S, off * S, off * S); c.fillStyle = '#fff'; c.fill(path); };
  draw(m);
  const M = m.getImageData(0, 0, P, P).data, field = (r: number) => { if (!canBlur()) return blurAlpha(M, P, r * S * 1.4); const b = mk(); b.filter = `blur(${r * S}px)`; draw(b); return b.getImageData(0, 0, P, P).data; };
  const A = field(3), B = field(9), h = (x: number, y: number) => { const i = ((y | 0) * P + (x | 0)) * 4 + 3; return Math.sqrt(Math.max(0, (A[i] * 0.45 + B[i] * 0.55) / 255 - 0.3)); };
  let x0 = P, x1 = 0, y0 = P, y1 = 0;
  for (let y = 0; y < P; y += 2) for (let x = 0; x < P; x += 2) if (M[(y * P + x) * 4 + 3] > 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  // soft shadow on whatever is already behind this part
  g.save(); g.globalCompositeOperation = 'source-atop'; g.shadowColor = stops[0]; g.shadowBlur = 5 * S; g.shadowOffsetY = 1.5 * S; g.setTransform(S, 0, 0, S, off * S, off * S); g.fillStyle = stops[0]; g.fill(path); g.restore();
  g.save(); g.setTransform(S, 0, 0, S, off * S, off * S); g.fillStyle = stops[1]; g.fill(path); g.restore();
  let sd = 7; const R = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
  const st = stops.map(hex), ramp = (t: number) => { t = Math.min(0.999, Math.max(0, t)) * (st.length - 1); const i = t | 0; return st[i].map((v, k) => Math.round(v + (st[i + 1][k] - v) * (t - i))).join(); };
  const count = Math.round((x1 - x0) * (y1 - y0) / (S * S) * 4.2), pts: [number, number, number][] = [];
  for (let i = 0; i < count; i++) { const x = x0 + R() * (x1 - x0), y = y0 + R() * (y1 - y0); if (M[((y | 0) * P + (x | 0)) * 4 + 3] > 128) pts.push([x, y, h(x, y) - (y - y0) / (y1 - y0) * 0.16 + R() * 0.1]); }
  pts.sort((a, b) => a[2] - b[2]);
  const e = 1.6 * S, H = Math.max(y1 - y0, 40 * S);
  for (const [x, y] of pts) {
    let nx = h(x - e, y) - h(x + e, y), ny = h(x, y - e) - h(x, y + e); const k = Math.hypot(nx, ny), steep = Math.min(1, k * 5), u = x / S - off, v = y / S - off;
    let s = 0.56 - nx * 1.1 - ny * 1.7 - (y - y0) / H * 0.2 + tone * 0.6 + (R() - 0.5) * 0.17 + Math.sin(u * 0.23 + Math.sin(v * 0.16) * 2) * 0.025;
    for (const [cx, cy, rx, ry, a] of light) { const q = Math.hypot((u - cx) / rx, (v - cy) / ry); if (q < 1.25) s += a * Math.min(1, (1.25 - q) * 3); }
    let dx = k ? nx / k * steep : 0, dy = (k ? ny / k * steep : 0) + 0.42; dx += (R() - 0.5) * (wild ? 1 : 0.6) + Math.sin(v * 0.2 + u * 0.12) * 0.16; dy += (R() - 0.5) * 0.5;
    const D = Math.hypot(dx, dy) || 1; dx /= D; dy /= D;
    const l = len * S * (3.2 + R() * 3.6), w = S * (0.28 + R() * 0.32), b = (R() - 0.5) * l * 0.4, ex = x + dx * l - dy * b, ey = y + dy * l + dx * b, mx = x + dx * l * 0.55, my = y + dy * l * 0.55;
    g.fillStyle = `rgba(${ramp(s)},.93)`; g.beginPath(); g.moveTo(x - dy * w, y + dx * w); g.quadraticCurveTo(mx - dy * w, my + dx * w, ex, ey); g.quadraticCurveTo(mx + dy * w, my - dx * w, x + dy * w, y - dx * w); g.fill();
  }
}
const drawn = new Map<string, Promise<string>>();
// One at a time, with a pause in between, so the app stays smooth. The same picture is drawn once.
let queue: Promise<unknown> = Promise.resolve();
export function once(key: string, draw: () => string | Promise<string>): Promise<string> {
  const old = drawn.get(key);
  if (old) return old;
  const job = queue.then(async () => {
    await new Promise((r) => setTimeout(r, 0));
    return draw();
  });
  queue = job.catch(() => drawn.delete(key));
  drawn.set(key, job);
  if (drawn.size > 80) drawn.delete(drawn.keys().next().value!);
  return job;
}
// shape 'hand' is the loose paw: one picture for every shape. The picture covers -10 to 110 in the 100 x 100 box.
export const drawFur = (shape: FurShape | 'hand', color: string, color2?: string, P = 480): Promise<string> =>
  once(`${shape} ${color} ${color2 ?? ''} ${P}`, () => {
    const [a, b, c, l] = palette(color, color2), stops = [mix(c, '#000000', 0.25), mix(c, b, 0.45), b, a, mix(l, '#ffffff', 0.35)];
    const parts: FurPart[] = shape === 'hand' ? [['M42 50A8 6.5 0 1 1 58 50A8 6.5 0 1 1 42 50Z', { len: 0.7, tone: 0.12 }]] : FUR[shape].parts;
    const cv = document.createElement('canvas');
    cv.width = cv.height = P;
    const g = cv.getContext('2d')!;
    for (const [d, o] of parts) furPart(g, P, d, stops, o);
    return cv.toDataURL('image/webp', 0.86);
  });
