// Client-safe provider metadata, contract types, and model helpers.
// Server-side catalog, key storage, detection, and HTTP calls live in src/lib/provider-*.ts.
import { API_PREFIX, parseApiModel } from "./models.ts";

// Where the owner gets a key and sees his usage. `mono`: a black logo that takes the text color.
export const PROVIDERS = [
  { id: "deepseek", name: "DeepSeek", keys: "https://platform.deepseek.com/api_keys", mono: false },
  { id: "gemini", name: "Google Gemini", keys: "https://aistudio.google.com/apikey", mono: false },
  { id: "openai", name: "OpenAI", keys: "https://platform.openai.com/api-keys", mono: true },
  { id: "openrouter", name: "OpenRouter", keys: "https://openrouter.ai/settings/keys", mono: true },
] as const;
export type ProviderId = (typeof PROVIDERS)[number]["id"];
export const CLAUDE_USAGE = "https://claude.ai/settings/usage";

export interface ProviderModel {
  id: string;
  name: string;
}

export interface CatalogModel extends ProviderModel {
  ctx?: number;
  in?: number;
  out?: number;
}

export interface ProviderUsage {
  kind: "balance" | "limit" | "none";
  text?: string;
  used?: number;
  limit?: number;
}

export interface AppUsage {
  in: number;
  out: number;
  cost: number | null;
}

// One key or one login. Its id never changes; the name is only a label the owner can change.
export interface Account {
  id: string; // MAIN_ACCOUNT or a random id
  name: string;
  hint: string; // last 4 characters of a key, "" for a login
  ok: boolean | null; // null: not checked yet
  error?: string;
  usage: ProviderUsage;
  who?: string; // which login this is (e-mail or plan), read from the CLI, never stored
  signIn?: string; // the command the owner runs in Terminal himself; only while this login does not work yet
}

export const CLI_IDS = { claude: "claude", codex: "codex-cli", opencode: "opencode-cli" } as const;
export type CliProviderId = (typeof CLI_IDS)[keyof typeof CLI_IDS];
export const isCliProvider = (id: string): id is CliProviderId => Object.values(CLI_IDS).includes(id as CliProviderId);

// hint, ok, error and usage are those of the default account.
export interface Conn {
  kind: "key" | "local" | "cli";
  accounts: Account[];
  defaultAccount: string;
  chatOnly?: boolean; // no tools: the guard and the approval cards do not reach this program
  note?: string; // something the owner has to know, e.g. that it reads his own instructions file
  id: string;
  name: string;
  hint: string;
  api: string;
  models: ProviderModel[];
  ok: boolean | null;
  error?: string;
  usage: ProviderUsage;
  app: AppUsage;
}

export interface Found {
  id: string;
  name: string;
  kind: "cli" | "server";
  state: "signed-in" | "installed" | "running";
  models?: ProviderModel[];
  cli?: { id: string; state: "on" | "off" | "sign-in" | "unsupported"; reason?: string }; // "Use CLI": on = connected and signed in, sign-in = connected but its login does not work
  api?: { id: string; name: string }; // the provider behind its "API key" button
}

// Saved with an answer that failed, so the buttons to switch are still there after a reload.
export interface ProviderFailure {
  code: "auth" | "credit" | "limit" | "rate" | "gone" | "version" | "unreachable" | "search" | "none" | "error"; // error: anything else that failed; none: no AI is connected at all; search: this model cannot search the web here
  provider: string; // "claude", a catalogue id or a CLI id
  providerName: string;
  account: string;
  accountName: string; // as it was called then
}

export interface ProviderSearchResult {
  id: string;
  name: string;
  doc: string;
  usable: boolean;
}

export interface ProviderDetail {
  id: string;
  name: string;
  doc: string;
  usable: boolean;
  models: CatalogModel[];
}

export const apiModelId = (providerId: string, modelId: string): `api:${string}/${string}` => `${API_PREFIX}${providerId}/${modelId}`;

export function providerOf(model: string | undefined): "claude" | null {
  return model?.startsWith("free:") || parseApiModel(model) !== null ? null : "claude";
}

export { API_PREFIX, parseApiModel };
