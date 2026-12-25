// Claude never talks to an own connector itself: it follows redirects and sign-in links to any address (checked 24-12). It
// talks to this relay on 127.0.0.1, which connects only to the address the owner added, checks and pins its IP on every
// connection, refuses redirects and adds the key. So the config file of a run holds no key either.
import { createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import { Transform } from "node:stream";
import { ConnectorError, type Open } from "./connectors-net.ts";
import { tr } from "./i18n.ts";

export interface Target {
  id: string;
  kind: "http" | "sse";
  url: string;
  headers: Record<string, string>;
}
// What went wrong last at a server. Claude itself only tells that something did.
export type Problem = { signIn: true } | { signIn: false; text: string };
type Find = (id: string) => Target | undefined;
interface Relay {
  key: Buffer;
  known: Map<string, { id: string; open: Open; find: Find }>;
  port?: Promise<number>;
  problems: Map<string, Problem>;
}
// globalThis: every route bundle has its own copy of this module, and there is one relay.
const g = globalThis as typeof globalThis & { __ohRelay?: Relay };
const relay: Relay = (g.__ohRelay ??= { key: randomBytes(32), known: new Map(), problems: new Map() });
export const relayProblem = (id: string) => relay.problems.get(id);

// Follows the content, so another key or address is another path, and the old path stops at once.
const pathOf = (t: Target) => createHmac("sha256", relay.key).update(JSON.stringify([t.id, t.kind, t.url, t.headers])).digest("hex");

/** The address claude gets for this server. `find` reads it again at every request. */
export async function relayUrl(t: Target, find: Find, open: Open): Promise<string> {
  const token = pathOf(t);
  relay.problems.delete(t.id);
  relay.known.set(token, { id: t.id, open, find });
  const port = await (relay.port ??= listen());
  return `http://127.0.0.1:${port}/${token}`;
}

function listen(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        handle(req, res);
      } catch {
        res.destroy(); // the storage could not be read: this request fails, the app goes on
      }
    });
    server.on("error", (err) => {
      relay.port = undefined;
      reject(err);
    });
    server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    server.unref();
  });
}

const pick = (from: http.IncomingHttpHeaders, names: RegExp) => Object.fromEntries(Object.entries(from).filter(([k, v]) => v !== undefined && names.test(k))) as http.OutgoingHttpHeaders;
const TO_APP = /^(accept|content-type|content-length|user-agent|last-event-id|mcp-.+)$/;
// Not www-authenticate (it names an address claude would visit), location or set-cookie.
const TO_CLAUDE = /^(content-type|content-encoding|cache-control|retry-after|mcp-.+)$/;

function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const stop = (status: number, text: string) => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(status, { "content-type": "text/plain" }).end(text);
  };
  res.on("error", () => {});
  const [, token, to] = /^\/([a-f0-9]{64})(?:\?to=([^&]*))?$/.exec(req.url ?? "") ?? [];
  const entry = relay.known.get(token);
  const target = entry?.find(entry.id);
  // Origin: only a browser sends it, and no browser belongs here.
  if (!entry || !target || pathOf(target) !== token || req.headers.origin) return stop(404, "Not found");
  // An address or a server that is refused, or not there. Not a connection claude closed itself.
  const fail = (err: unknown) => {
    const text = err instanceof ConnectorError ? err.message : tr("The app could not be reached.");
    if (!res.destroyed) relay.problems.set(target.id, { signIn: false, text });
    stop(502, text);
  };
  let url = target.url;
  try {
    if (to !== undefined) url = messageUrl(decodeURIComponent(to), target.url);
    const up = entry.open(url, { method: req.method, headers: { ...pick(req.headers, TO_APP), ...target.headers } });
    up.on("error", fail);
    up.on("upgrade", (_r, socket) => {
      socket.destroy();
      fail(new ConnectorError(tr("This app does not answer like an MCP server.")));
    });
    up.on("response", (r) => {
      const status = r.statusCode ?? 502;
      r.on("error", () => res.destroy());
      if (status >= 300 && status < 400) {
        r.resume();
        return fail(new ConnectorError(tr("This address redirects. Use the final address instead.")));
      }
      if (status === 401 || status === 403) relay.problems.set(target.id, { signIn: true });
      try {
        res.writeHead(status, pick(r.headers, TO_CLAUDE)); // throws on a status or header that cannot exist
        res.flushHeaders(); // a stream can stay silent for long
      } catch {
        r.resume();
        return fail(new ConnectorError(tr("This app does not answer like an MCP server.")));
      }
      const body = target.kind === "sse" && req.method === "GET" && status === 200 ? r.pipe(endpointThrough(token, target.url)) : r;
      body.on("error", () => res.destroy());
      body.pipe(res);
    });
    res.on("close", () => up.destroy());
    req.pipe(up);
  } catch (err) {
    fail(err);
  }
}

// An SSE server names the address for messages itself. Only on its own origin.
function messageUrl(to: string, base: string): string {
  const url = URL.canParse(to, base) ? new URL(to, base) : null;
  if (!url || url.origin !== new URL(base).origin || url.username || url.password) throw new ConnectorError(tr("This app points to another address."));
  return url.href;
}

// Lets the stream through and turns the address in its "endpoint" event into one of the relay. latin1 keeps every byte.
function endpointThrough(token: string, base: string): Transform {
  let held = "";
  let done = false;
  return new Transform({
    transform(chunk: Buffer, _enc, next) {
      if (done) return next(null, chunk);
      held += chunk.toString("latin1");
      try {
        for (let m; !done && (m = /\r?\n\r?\n/.exec(held)); ) {
          const event = held.slice(0, m.index);
          held = held.slice(m.index + m[0].length);
          const lines = event.split(/\r?\n/);
          if (lines.some((l) => /^event: ?endpoint$/.test(l))) {
            done = true;
            const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
            this.push(`event: endpoint\ndata: /${token}?to=${encodeURIComponent(messageUrl(data, base))}\n\n`);
          } else this.push(Buffer.from(`${event}\n\n`, "latin1"));
        }
        if (held.length > 65_536) throw new ConnectorError(tr("This app does not answer like an MCP server."));
      } catch (err) {
        return next(err as Error);
      }
      if (done && held) {
        this.push(Buffer.from(held, "latin1"));
        held = "";
      }
      next();
    },
  });
}
