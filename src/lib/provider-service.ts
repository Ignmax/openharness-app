// Orchestration for /api/providers and /api/chat external provider routing.
// Pure apart from injected stores/fetch (no "@/" imports), so node --test can drive it end-to-end.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountDir, accountEnv, checkLogin, cliBin, CLI_NAMES, cliStore, codexStoreArgs, forgetModels, listCliModels, runCli, sameFolder, signInCommand, type ClaudeStatus, type CliStore } from "./cli-accounts.ts";
import type { ChatCli } from "./cli-chat.ts";
import { mayLeaveMac } from "./free-llm.ts";
import { isAccountId, isModelId, MAIN_ACCOUNT, MODELS, parseApiModel, type Pick as ModelPick } from "./models.ts";
import { mustStayOnClaude, type Bot } from "./personal.ts";
import { getCatalogProvider, getLocalServer, getProviderDetail, usableProviderApi } from "./provider-catalog.ts";
import { fetchProviderUsage, testProviderKey, type ResolvedProvider } from "./provider-client.ts";
import { detectFound, probeLocalServer, type DetectFoundOptions } from "./provider-found.ts";
import { providerKeys, scrubKey, validateApiKey, validateProviderId, type KeyStore } from "./provider-keys.ts";
import { providerUsage, type UsageStore } from "./provider-usage.ts";
import { decideByRules, lastProject, type ProjectEntry } from "./router.ts";
import { CLI_IDS, isCliProvider, type Account, type CliProviderId, type Conn, type Found, type ProviderDetail, type ProviderFailure, type ProviderModel, type ProviderUsage } from "./providers.ts";
import type { ChatThread } from "./types";
import { tr } from "./i18n.ts";

export interface CachedProviderStatus {
  who?: string; // which login, for the screen only
  ok: boolean | null;
  error?: string;
  usage: ProviderUsage;
  models?: ProviderModel[];
}

// Holds non-secret runtime status (ok/error/usage/live models) per key or login across dev hot reloads. Never holds keys.
const g = globalThis as unknown as { __ohProviderCache?: Map<string, CachedProviderStatus> };
export const defaultStatusCache: Map<string, CachedProviderStatus> = (g.__ohProviderCache ??= new Map());

export interface ProviderServiceDeps {
  keys?: KeyStore;
  usage?: UsageStore;
  statusCache?: Map<string, CachedProviderStatus>;
  fetchFn?: typeof fetch;
  found?: DetectFoundOptions;
  now?: Date;
  cli?: CliStore;
  claudeStatus?: (account: string) => Promise<ClaudeStatus>; // claude.ts, which node --test does not load
  listModels?: (cli: ChatCli, account: string) => Promise<ProviderModel[]>;
  logout?: typeof runCli;
  onRemoved?: (provider: CliProviderId, account: string) => void;
}

export function resolveProvider(id: string, local: boolean): ResolvedProvider | null {
  if (local) {
    const srv = getLocalServer(id);
    if (!srv) return null;
    return { id: srv.id, name: srv.name, kind: "openai", api: srv.api, local: true, models: [] };
  }
  const entry = getCatalogProvider(id);
  if (!entry || (entry.kind !== "openai" && entry.kind !== "anthropic")) return null;
  const api = usableProviderApi(entry.api);
  if (!api) return null;
  return { id: entry.id, name: entry.name, kind: entry.kind, api, local: false, models: entry.models };
}

export function resolveConnectedProvider(
  providerId: string,
  keys: KeyStore = providerKeys,
  account?: string
): { provider: ResolvedProvider; key: string } | null {
  const stored = keys.get(providerId, account);
  if (!stored) return null;
  const provider = resolveProvider(providerId, stored.local);
  if (!provider) return null;
  return { provider, key: stored.key };
}

export type AccountRef = { id: string; name: string };
export type Answerer =
  | { kind: "claude"; account: AccountRef }
  | { kind: "api"; providerId: string; modelId: string; provider: ResolvedProvider; key: string; account: AccountRef }
  | { kind: "cli"; providerId: ChatCli; modelId: string; account: AccountRef }
  | { kind: "fail"; fail: ProviderFailure; reason: string };

const isChatCli = (id: string): id is ChatCli => id === CLI_IDS.codex || id === CLI_IDS.opencode;

export function failure(code: ProviderFailure["code"], provider: string, providerName: string, account: AccountRef, reason: string): Answerer & { kind: "fail" } {
  return { kind: "fail", fail: { code, provider, providerName, account: account.id, accountName: account.name }, reason };
}

export function claudeAnswerer(account: string | undefined, cli: CliStore = cliStore): Answerer {
  const login = cli.get("claude", account);
  if (login?.ready) return { kind: "claude", account: { id: login.id, name: login.name } };
  const id = account ?? cli.info("claude")!.defaultAccount;
  return failure("gone", "claude", "Claude", { id, name: login?.name ?? "" }, login ? tr("This Claude login has not passed its check. Check it in Settings or choose another one.") : tr("That Claude login no longer exists. Choose another one."));
}

// Who answers a pick. A login or key that was asked for and is not there fails: never another one in its place.
// That also goes for a provider that was removed altogether.
export function resolveAnswerer(pick: ModelPick, o: { keys?: KeyStore; cli?: CliStore } = {}): Answerer {
  const keys = o.keys ?? providerKeys;
  const cli = o.cli ?? cliStore;
  const api = parseApiModel(pick.model);
  if (!api) return claudeAnswerer(pick.model === "auto" || isModelId(pick.model) ? pick.account : undefined, cli);
  const { providerId, modelId } = api;
  if (isChatCli(providerId)) {
    const entry = cli.info(providerId);
    const login = cli.get(providerId, pick.account);
    const name = CLI_NAMES[providerId];
    if (login?.ready) return { kind: "cli", providerId, modelId, account: { id: login.id, name: login.name } };
    return failure("gone", providerId, name, { id: pick.account ?? entry?.defaultAccount ?? "", name: login?.name ?? "" }, login ? tr("This {name} login has not passed its check. Check it in Settings or choose another one.", { name }) : tr("That {name} login no longer exists. Choose another one.", { name }));
  }
  const entry = keys.info(providerId);
  const id = pick.account ?? entry?.defaultAccount ?? "";
  const known = entry?.accounts.find((a) => a.id === id);
  const target = resolveConnectedProvider(providerId, keys, id);
  if (target && known) return { kind: "api", providerId, modelId, ...target, account: { id, name: known.name } };
  const name = getCatalogProvider(providerId)?.name ?? providerId;
  return failure("gone", providerId, name, { id, name: known?.name ?? "" }, tr("That {name} key no longer exists. Choose another one.", { name }));
}

// Is there anything else the owner could switch to when this Claude login does not work?
export function hasOtherAccount(claude: string, o: { keys?: KeyStore; cli?: CliStore } = {}): boolean {
  const keys = o.keys ?? providerKeys;
  const cli = o.cli ?? cliStore;
  return (
    cli.info("claude")!.accounts.some((a) => a.id !== claude && a.ready) ||
    keys.listHints().length > 0 ||
    [CLI_IDS.codex, CLI_IDS.opencode].some((c) => cli.info(c)?.accounts.some((a) => a.ready))
  );
}

// Exact privacy gate shared by chat/route.ts and tests: any connector, project, private word, or doubt stays on Claude.
export function mayUseExternalProvider(o: {
  thread?: ChatThread;
  bots: Bot[];
  content: string;
  projects: ProjectEntry[];
  threads: ChatThread[];
}): boolean {
  // What an asked bot answered may hold its connectors' data (run-plan.ts): such a chat stays on Claude.
  if (o.thread?.messages?.some((m) => m.role === "assistant" && /^Asked @/m.test(m.content))) return false;
  if (o.thread && mustStayOnClaude(o.thread, o.bots)) return false;
  return mayLeaveMac(o.content, decideByRules(o.content, o.projects, lastProject(o.threads)));
}

export function getDetailOrLocal(id: string): ProviderDetail | null {
  const cat = getProviderDetail(id);
  if (cat) return cat;
  const local = getLocalServer(id);
  if (!local) return null;
  return { id: local.id, name: local.name, doc: local.doc, usable: false, models: [] };
}

const NONE_USAGE: ProviderUsage = { kind: "none" };
const cacheKey = (provider: string, account: string) => `${provider}:${account}`;

// A chat found out that a key or login does not work: Settings shows it.
export function noteAccountError(provider: string, account: string, error: string, statusCache = defaultStatusCache) {
  const prev = statusCache.get(cacheKey(provider, account));
  statusCache.set(cacheKey(provider, account), { ...prev, ok: false, error, usage: prev?.usage ?? NONE_USAGE });
}

// It answered again: what an earlier chat found no longer holds.
export function noteAccountOk(provider: string, account: string, statusCache = defaultStatusCache) {
  const prev = statusCache.get(cacheKey(provider, account));
  if (prev?.ok !== false) return;
  const { error: _, ...rest } = prev;
  statusCache.set(cacheKey(provider, account), { ...rest, ok: true });
}

// What the owner has to know before he uses Codex: it adds its own instructions file to every chat, and has no switch for
// that (checked against codex 0.180.0, tests/cli-guard.test.mjs). Only whether the file is there is looked at.
export function codexNote(home: string): string | undefined {
  const file = ["AGENTS.override.md", "AGENTS.md"].find((f) => (fs.statSync(path.join(home, f), { throwIfNoEntry: false })?.size ?? 0) > 0);
  return file && tr("Codex sends your own instructions file ({file}) along with every chat.", { file: path.join(home, file) });
}

function headline(accounts: Account[], def: string) {
  const main = accounts.find((a) => a.id === def);
  return {
    hint: main?.hint ?? "",
    ok: main ? main.ok : false,
    ...(main ? main.error && { error: main.error } : { error: tr("The default one is gone.") }),
    usage: main?.usage ?? NONE_USAGE,
  };
}

function cliAccounts(id: CliProviderId, cli: CliStore, statusCache: Map<string, CachedProviderStatus>, main?: ClaudeStatus): Account[] {
  return cli.info(id)!.accounts.map((a) => {
    const seen = statusCache.get(cacheKey(id, a.id));
    const live = main && a.id === MAIN_ACCOUNT ? main : null; // the only one that is asked without being asked for
    const ok = live ? live.loggedIn : (seen?.ok ?? (a.ready ? true : null));
    const error = live ? (live.loggedIn ? undefined : tr("Claude is not logged in here.")) : seen?.ok === false ? seen.error : undefined;
    const who = live?.who ?? seen?.who;
    return {
      id: a.id,
      name: a.name,
      hint: "",
      ok,
      ...(error && { error }),
      usage: NONE_USAGE,
      ...(who && { who }),
      ...((!a.ready || ok === false) && { signIn: signInCommand(id, a.id, cli.root) }),
    };
  });
}

// "Found on this Mac" is about the login of the Mac itself, not about the extra ones.
const cliState = (accounts: Account[]) => (accounts.find((a) => a.id === MAIN_ACCOUNT)?.signIn ? "sign-in" : "on");

export async function getProvidersOverview(deps: ProviderServiceDeps = {}): Promise<{ connected: Conn[]; found: Found[]; claude: Conn }> {
  const keys = deps.keys ?? providerKeys;
  const usage = deps.usage ?? providerUsage;
  const statusCache = deps.statusCache ?? defaultStatusCache;
  const cli = deps.cli ?? cliStore;
  const listModels = deps.listModels ?? ((id, account) => listCliModels(id, account, cli.root));
  const now = deps.now ?? new Date();
  const found = await detectFound({ fetchFn: deps.fetchFn, ...deps.found });
  const foundById = new Map(found.map((f) => [f.id, f]));

  const connected: Conn[] = [];
  for (const h of keys.listHints()) {
    const provider = resolveProvider(h.id, h.local);
    const entry = keys.info(h.id);
    if (!provider || !entry) continue;
    const probe = h.local ? foundById.get(h.id) : undefined;
    if (h.local) {
      const key = cacheKey(h.id, entry.defaultAccount);
      const prev = statusCache.get(key);
      statusCache.set(
        key,
        probe?.state === "running"
          ? { ok: true, usage: NONE_USAGE, models: probe.models ?? [] }
          : { ok: false, error: tr("{name} did not answer.", { name: provider.name }), usage: NONE_USAGE, models: prev?.models ?? [] }
      );
    }
    const accounts: Account[] = entry.accounts.map((a) => {
      const seen = statusCache.get(cacheKey(h.id, a.id));
      return { id: a.id, name: a.name, hint: a.hint, ok: seen?.ok ?? null, ...(seen?.ok === false && seen.error ? { error: seen.error } : {}), usage: seen?.usage ?? NONE_USAGE };
    });
    const live = statusCache.get(cacheKey(h.id, entry.defaultAccount))?.models ?? [];
    connected.push({
      id: provider.id,
      name: provider.name,
      kind: entry.local ? "local" : "key",
      accounts,
      defaultAccount: entry.defaultAccount,
      api: provider.api,
      models: provider.models.length ? provider.models.map((m) => ({ id: m.id, name: m.name })) : live,
      ...headline(accounts, entry.defaultAccount),
      app: usage.get(h.id, now),
    });
  }

  for (const id of [CLI_IDS.codex, CLI_IDS.opencode]) {
    const entry = cli.info(id);
    if (!entry) continue;
    const accounts = cliAccounts(id, cli, statusCache);
    const login = cli.get(id);
    const note = id === CLI_IDS.codex && login ? codexNote(accountEnv(id, login.id, cli.root).CODEX_HOME ?? path.join(os.homedir(), ".codex")) : undefined;
    connected.push({
      id,
      name: CLI_NAMES[id],
      kind: "cli",
      chatOnly: true,
      ...(note && { note }),
      accounts,
      defaultAccount: entry.defaultAccount,
      api: "",
      models: login?.ready ? await listModels(id, login.id) : [],
      ...headline(accounts, entry.defaultAccount),
      app: usage.get(id, now),
    });
    const button = found.find((f) => f.cli?.id === id)?.cli;
    if (button?.state === "off" && entry.accounts.some((a) => a.id === MAIN_ACCOUNT && a.ready)) button.state = cliState(accounts);
  }

  const main = deps.claudeStatus && foundById.has("claude") ? await deps.claudeStatus(MAIN_ACCOUNT) : undefined;
  const accounts = cliAccounts("claude", cli, statusCache, main ?? { loggedIn: foundById.get("claude")?.state === "signed-in" });
  const button = foundById.get("claude")?.cli;
  if (button?.state === "on") button.state = cliState(accounts);
  const def = cli.info("claude")!.defaultAccount;
  const claude: Conn = {
    id: "claude",
    name: "Claude",
    kind: "cli",
    accounts,
    defaultAccount: def,
    api: "",
    models: MODELS.map((m) => ({ id: m.id, name: m.label })),
    ...headline(accounts, def),
    app: usage.get("claude", now),
  };
  return { connected, found, claude };
}

const ACTIONS = ["test", "save", "use", "add-login", "check-login", "rename", "default", "refresh", "remove"];
const answer = (body: Record<string, unknown>) => ({ status: 200, body });
const fail = (error: string, more: Record<string, unknown> = {}) => answer({ ok: false, error, ...more });

export async function handleProviderAction(
  body: Record<string, unknown>,
  deps: ProviderServiceDeps = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const action = typeof body.action === "string" ? body.action : "";
  if (!ACTIONS.includes(action)) return { status: 400, body: { ok: false, error: tr("Unknown action.") } };

  let id: string;
  try {
    id = validateProviderId(body.id);
  } catch {
    return fail(tr("Unknown provider."));
  }
  if (body.account !== undefined && !isAccountId(body.account)) return fail(tr("Unknown account."));
  const account = body.account as string | undefined;
  try {
    return isCliProvider(id) ? await cliAction(action, id, account, body, deps) : await keyAction(action, id, account, body, deps);
  } catch (err) {
    // The stores say what is wrong with a name or a choice, in words the owner can read.
    return fail(scrubKey(err instanceof Error ? err.message : tr("Request failed."), typeof body.key === "string" ? body.key : undefined));
  }
}

async function cliAction(action: string, id: CliProviderId, account: string | undefined, body: Record<string, unknown>, deps: ProviderServiceDeps) {
  const cli = deps.cli ?? cliStore;
  const statusCache = deps.statusCache ?? defaultStatusCache;
  const name = CLI_NAMES[id];
  const forget = (login: string) => {
    statusCache.delete(cacheKey(id, login));
    if (id !== "claude") forgetModels(id, login, cli.root);
  };
  const check = async (login: string) => {
    forget(login);
    const res = await checkLogin(id, login, { store: cli, claudeStatus: deps.claudeStatus });
    statusCache.set(cacheKey(id, login), res.ok ? { ok: true, usage: NONE_USAGE, who: res.who } : { ok: false, error: res.error, usage: NONE_USAGE });
    return res;
  };

  switch (action) {
    case "add-login": {
      if (!cliBin(id)) return fail(tr("{name} is not installed.", { name }));
      const hadMain = id === "claude" && (await deps.claudeStatus?.(MAIN_ACCOUNT))?.loggedIn === true;
      const login = cli.add(id, body.name, { hadMain });
      return answer({ ok: true, account: login, command: signInCommand(id, login, cli.root) });
    }
    case "use": {
      if (id === "claude") return fail(tr("Claude is already connected."));
      const res = await check(MAIN_ACCOUNT);
      if (!res.ok) return fail(tr("{error} Type `{command}` in Terminal first.", { error: res.error, command: signInCommand(id, MAIN_ACCOUNT, cli.root) }));
      cli.connect(id);
      return answer({ ok: true });
    }
    case "check-login": {
      if (!account || !cli.info(id)?.accounts.some((a) => a.id === account)) return fail(tr("That login no longer exists."));
      const res = await check(account);
      if (!(id === "claude" && account === MAIN_ACCOUNT)) cli.markReady(id, account, res.ok);
      return res.ok ? answer({ ok: true, ...(res.who && { who: res.who }) }) : fail(res.error);
    }
    case "rename": {
      if (!account) return fail(tr("That login no longer exists."));
      cli.rename(id, account, body.name);
      return answer({ ok: true });
    }
    case "default": {
      if (!account) return fail(tr("That login no longer exists."));
      cli.setDefault(id, account);
      return answer({ ok: true });
    }
    case "refresh": {
      const login = account ?? cli.info(id)?.defaultAccount;
      if (!login || !cli.info(id)?.accounts.some((a) => a.id === login)) return fail(tr("That login no longer exists."), { usage: NONE_USAGE });
      const res = await check(login);
      return res.ok ? answer({ ok: true, usage: NONE_USAGE }) : fail(res.error, { usage: NONE_USAGE });
    }
    case "remove": {
      const entry = cli.info(id);
      if (!account && id === "claude") return fail(tr("Claude cannot be removed."));
      // The whole program: the default goes last, it cannot leave before the others.
      const all = entry?.accounts.map((a) => a.id) ?? [];
      const going = account ? [account] : [...all.filter((a) => a !== entry?.defaultAccount), ...all.filter((a) => a === entry?.defaultAccount)];
      for (const login of going) {
        cli.canRemove(id, login);
        deps.onRemoved?.(id, login); // nothing keeps working with it while it goes
        // An added login is logged out by the program itself. The one of this Mac is never touched: Claude only logs
        // out when it says this login lives in its own folder, else the logout could hit the one of this Mac.
        let own = login !== MAIN_ACCOUNT && id !== "opencode-cli";
        if (own && id === "claude") {
          const s = await deps.claudeStatus?.(login);
          own = !!(s?.loggedIn && s.configDirectory && sameFolder(s.configDirectory, accountDir(id, login, cli.root)));
        }
        if (own) {
          await (deps.logout ?? runCli)(id, login, id === "claude" ? ["auth", "logout"] : ["logout", ...codexStoreArgs(login)], { root: cli.root }).catch(() => {});
        }
        cli.remove(id, login);
        forget(login);
      }
      return answer({ ok: true });
    }
    default:
      return fail(tr("{name} logs in by itself; it takes no key here.", { name }));
  }
}

async function keyAction(action: string, id: string, account: string | undefined, body: Record<string, unknown>, deps: ProviderServiceDeps) {
  const keys = deps.keys ?? providerKeys;
  const statusCache = deps.statusCache ?? defaultStatusCache;
  const fetchFn = deps.fetchFn;

  if (action === "add-login" || action === "check-login") return fail(tr("Only a CLI has logins."));

  if (action === "remove") {
    const all = keys.info(id)?.accounts.map((a) => a.id) ?? [];
    if (account) keys.removeAccount(id, account);
    else keys.remove(id);
    for (const a of account ? [account] : all) statusCache.delete(cacheKey(id, a));
    return answer({ ok: true });
  }

  if (action === "rename" || action === "default") {
    if (!account || keys.info(id)?.local !== false) return fail(tr("That key no longer exists."));
    if (action === "rename") keys.rename(id, account, body.name);
    else keys.setDefault(id, account);
    return answer({ ok: true });
  }

  if (action === "use") {
    const local = getLocalServer(id);
    if (!local) return fail(tr("Only local servers can be connected without a key."));
    const probe = await probeLocalServer(local.id, { fetchFn, timeoutMs: 1500 });
    if (!probe.ok) return fail(probe.error || tr("{name} did not answer.", { name: local.name }));
    keys.setLocal(local.id);
    statusCache.set(cacheKey(local.id, MAIN_ACCOUNT), { ok: true, usage: NONE_USAGE, models: probe.models });
    return answer({ ok: true });
  }

  if (action === "refresh") {
    const login = account ?? keys.info(id)?.defaultAccount;
    const stored = login ? keys.get(id, login) : null;
    if (!login || !stored) return fail(tr("Provider is not connected."), { usage: NONE_USAGE });
    const slot = cacheKey(id, login);
    const prev = statusCache.get(slot);
    if (stored.local) {
      const local = getLocalServer(id);
      if (!local) return fail(tr("Unknown provider."), { usage: NONE_USAGE });
      const probe = await probeLocalServer(local.id, { fetchFn, timeoutMs: 1500 });
      statusCache.set(slot, {
        ok: probe.ok,
        ...(probe.error ? { error: probe.error } : {}),
        usage: NONE_USAGE,
        models: probe.ok ? probe.models : prev?.models,
      });
      return probe.ok ? answer({ ok: true, usage: NONE_USAGE }) : fail(probe.error || tr("{name} did not answer.", { name: local.name }), { usage: NONE_USAGE });
    }

    const provider = resolveProvider(id, false);
    if (!provider) return fail(tr("Unknown provider."), { usage: NONE_USAGE });
    const res = await testProviderKey(provider, stored.key, { fetchFn });
    if (!res.ok) {
      const error = scrubKey(res.error || tr("{name} did not answer.", { name: provider.name }), stored.key);
      statusCache.set(slot, { ok: false, error, usage: prev?.usage ?? NONE_USAGE, models: prev?.models });
      return fail(error, { usage: NONE_USAGE });
    }
    const usageCheck: { usage: ProviderUsage; authError?: string } = res.usage
      ? { usage: res.usage }
      : await fetchProviderUsage(provider, stored.key, { fetchFn });
    if (usageCheck.authError) {
      const error = scrubKey(usageCheck.authError, stored.key);
      statusCache.set(slot, { ok: false, error, usage: NONE_USAGE, models: prev?.models });
      return fail(error, { usage: NONE_USAGE });
    }
    statusCache.set(slot, { ok: true, usage: usageCheck.usage, models: res.models ?? prev?.models });
    return answer({ ok: true, usage: usageCheck.usage });
  }

  // action === "test" | "save"
  const provider = resolveProvider(id, false);
  if (!provider) return fail(tr("This provider cannot be used with an API key."));
  let key: string;
  try {
    key = validateApiKey(body.key);
  } catch (err) {
    return fail(err instanceof Error ? err.message : tr("This key is not valid."));
  }
  if (action === "save" && account && !keys.info(id)?.accounts.some((a) => a.id === account)) return fail(tr("That key no longer exists."));

  const res = await testProviderKey(provider, key, { fetchFn });
  if (!res.ok) return fail(scrubKey(res.error || tr("{name} did not answer.", { name: provider.name }), key));
  if (action === "test") return answer({ ok: true });

  // action === "save": tested cleanly first, now persist key with mode 0600.
  let saved = account;
  if (saved) keys.replace(provider.id, saved, key, body.name);
  else saved = keys.add(provider.id, key, body.name);
  const usageCheck: { usage: ProviderUsage; authError?: string } = res.usage
    ? { usage: res.usage }
    : await fetchProviderUsage(provider, key, { fetchFn });
  statusCache.set(cacheKey(provider.id, saved), { ok: true, usage: usageCheck.usage, models: res.models });
  return answer({ ok: true, account: saved });
}
