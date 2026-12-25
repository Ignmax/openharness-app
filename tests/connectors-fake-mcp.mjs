// A tiny MCP server for the tests: over loopback http (startHttp) or over stdio (run as a program). No dependencies.
import http from "node:http";
import readline from "node:readline";

export const TOOLS = ["list_x", "a.b", "send_mail"].map((name) => ({ name, description: `Does ${name}`, inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }));

export function answer(m) {
  if (m.id === undefined) return null;
  if (m.method === "initialize") return { jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } };
  if (m.method === "tools/list") return { jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } };
  return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no such method" } };
}

// token: needed in Authorization. silent: never answers. redirect: sends everyone there. echo: an error that repeats the token.
export async function startHttp({ token, silent, redirect, echo } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      if (silent) return;
      if (redirect) return void res.writeHead(307, { location: redirect }).end();
      if (echo) return void res.writeHead(500).end(`bad header ${req.headers.authorization}`);
      if (token && req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401).end("no");
      if (req.method !== "POST") return void res.writeHead(405).end();
      const out = answer(JSON.parse(body));
      if (!out) return void res.writeHead(202).end();
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, seen, close: () => (server.closeAllConnections(), new Promise((r) => server.close(r))) };
}

if (process.argv[1] === import.meta.filename) {
  if (process.env.FAKE_TOKEN !== "local-secret-value") process.exit(3);
  readline.createInterface({ input: process.stdin }).on("line", (l) => {
    const out = answer(JSON.parse(l));
    if (out) process.stdout.write(JSON.stringify(out) + "\n");
  });
}
