// The live preview of a Code project: which addresses it may show, and the text its comments become in the chat.
export interface Mark { n: number; points: [number, number][]; text: string } // points in percent of the viewport

const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);

// Only a plain-http server on this Mac, never the app's own port. Returns what the iframe loads.
export function previewAddress(input: string, app: { hostname: string; port: string }): { url: string; src: string } | null {
  const text = input.trim();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" || u.username || u.password || !LOCAL.has(u.hostname)) return null;
  if ((u.port || "80") === (app.port || "80")) return null;
  const url = u.href;
  // Cookies ignore the port: on the app's own host name the framed server would receive the app's session cookie.
  if (u.hostname === app.hostname) u.hostname = app.hostname === "localhost" ? "127.0.0.1" : "localhost";
  return { url, src: u.href };
}

export function area(points: [number, number][]) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

export function commentsText(url: string, w: number, h: number, marks: Mark[]): string {
  const lines = marks.map((m) => {
    const a = area(m.points);
    const size = a.width || a.height ? `, area ${Math.round(a.width)}% x ${Math.round(a.height)}%` : "";
    return `${m.n}. at ${Math.round(a.left + a.width / 2)}% from the left, ${Math.round(a.top + a.height / 2)}% from the top${size}: ${m.text.trim()}`;
  });
  return `Comments on the preview of ${url} (viewport ${w} x ${h} px)\n${lines.join("\n")}`;
}
