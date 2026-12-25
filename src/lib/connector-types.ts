// Connectors the owner adds himself (MCP servers): the types of /api/connectors and pure helpers. No fs and no "@/" imports,
// so the browser and node --test can load it.

import { mark } from "./i18n.ts";
export type CustomConnectorId = `cx_${string}`;
export type ConnectorKind = "http" | "sse" | "stdio";
export type ReadPolicy = "ask" | "allow"; // allow: only the tools in allowTools run without a card
export type WritePolicy = "ask" | "never"; // every tool that is not in allowTools counts as a write

export interface ConnectorTest {
  at: number;
  ok: boolean;
  error?: string;
  tools: string[];
  reads?: string[]; // tools that say themselves they only read. For showing only: it decides nothing
}
// What GET gives per server. A secret never leaves the server: only the names of the headers (stdio: of the variables).
export interface ConnectorView {
  id: CustomConnectorId;
  name: string;
  kind: ConnectorKind;
  url: string; // without the values of a query; stdio: the program and its arguments
  enabled: boolean;
  hasSecret: boolean;
  headerNames: string[];
  reads: ReadPolicy;
  writes: WritePolicy;
  allowTools: string[];
  lastTest: ConnectorTest | null;
  catalog?: string; // the entry of connector-catalog.ts with this address
}
// A program on this Mac that OpenHarness knows. Only offered when it is installed.
export interface LocalConnector {
  key: string;
  name: string;
  command: string;
  secrets: string[]; // names to fill in `headers` of the add action
}
export interface ConnectorsResponse {
  connectors: ConnectorView[];
  local: LocalConnector[];
}
export interface RegistryHeader {
  name: string;
  description: string;
  required: boolean;
  secret: boolean;
  value: string; // e.g. "Bearer {api_key}": the part in braces is for the owner to fill in, "" when there is no template
}
export interface RegistryRemote {
  kind: "http" | "sse";
  url: string;
  headers: RegistryHeader[];
  addable: boolean;
}
export interface RegistryEntry {
  id: string; // the name in the registry, e.g. "com.example/notes"
  name: string;
  description: string;
  version: string;
  website: string; // https address, or ""
  remotes: RegistryRemote[];
  addable: boolean; // false: nothing here can be added
  reason?: string; // why not
}

// POST /api/connectors. Every answer that is not 200 is { error: string }.
export type ConnectorRequest =
  | { action: "search"; query: string; limit?: number; cursor?: string } // -> SearchResponse
  | { action: "add"; kind: "http" | "sse"; name: string; url: string; headers?: Record<string, string> } // -> ChangeResponse
  | { action: "add"; kind: "stdio"; local: string; name?: string; headers?: Record<string, string>; consent: true } // -> ChangeResponse
  // headers replaces all of them; left out keeps what is stored. -> ChangeResponse
  | { action: "save"; id: string; name?: string; enabled?: boolean; headers?: Record<string, string>; reads?: ReadPolicy; writes?: WritePolicy; allowTools?: string[] }
  | { action: "test"; id: string } // -> ChangeResponse; the result is in lastTest, also when it failed
  | { action: "delete"; id: string }; // -> ChangeResponse with the new state (the bots lost the id)
export interface SearchResponse {
  results: RegistryEntry[];
  nextCursor: string | null;
}
export interface ChangeResponse extends ConnectorsResponse {
  id: string;
  state?: unknown; // delete only: the same slim state /api/personal gives
}

// === pure helpers ===
export const isCustomId = (id: unknown): id is CustomConnectorId => typeof id === "string" && /^cx_[a-f0-9]{12}$/.test(id);
// Any server that could be ours, also an id that was removed.
export const isCustomTool = (toolName: string) => toolName.startsWith("mcp__cx_");
export const customPrefix = (id: string) => `mcp__${id}__`;

// One plain line: no control, bidi or zero-width characters, and nothing that could close a quote or a tag in a prompt.
export const cleanLabel = (s: string, max = 40) =>
  s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"<>`]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();

// What claude makes of a tool name; two tools that become the same name are never trusted.
const claudeName = (t: string) => t.replace(/[^A-Za-z0-9_-]/g, "_");
export const trustable = (tools: string[]) => tools.filter((t) => claudeName(t) === t && tools.filter((x) => claudeName(x) === t).length === 1);

export interface CustomRule {
  id: string;
  enabled: boolean;
  reads: ReadPolicy;
  writes: WritePolicy;
  allowTools: string[];
}
// The name and annotations of a tool come from its server, so they decide nothing: only the list the owner made does.
export function customToolRule(toolName: string, on: string[], servers: CustomRule[]): "allow" | "card" | "deny" {
  const s = servers.find((x) => toolName.startsWith(customPrefix(x.id)));
  if (!s?.enabled || !on.includes(s.id)) return "deny";
  if (s.allowTools.includes(toolName.slice(customPrefix(s.id).length))) return s.reads === "allow" ? "allow" : "card";
  return s.writes === "never" ? "deny" : "card";
}

// The names the owner gave, for cards and activity lines. globalThis: every route bundle has its own copy of this module.
const g = globalThis as typeof globalThis & { __ohConnectorNames?: Map<string, string> };
export const connectorNames = (g.__ohConnectorNames ??= new Map());
export function customTool(toolName: string): { name: string; tool: string } | null {
  const m = /^mcp__(cx_[a-f0-9]+)__([\s\S]*)$/.exec(toolName);
  return m && { name: connectorNames.get(m[1]) ?? mark("Unknown app"), tool: m[2] };
}
