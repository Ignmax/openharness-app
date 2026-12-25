import { randomUUID } from "node:crypto";
import path from "node:path";
import { NextResponse } from "next/server";
import { loadState, updateState } from "@/lib/store";
import { sanitizeErrorMessage } from "@/lib/security";
import { getAuthStatus, isBusy, runClaude, takeTurn, warmClaude, type RunOpts } from "@/lib/claude";
import { claudeFailure, replayText, parseHandoff } from "@/lib/claude-stream";
import { CLI_NAMES } from "@/lib/cli-accounts";
import { CliError, runCliChat } from "@/lib/cli-chat";
import { approvals } from "@/lib/approvals";
import { scrubConnectors } from "@/lib/connectors";
import { followRun, listRuns, startRun, stopRun } from "@/lib/run-live";
import { asksToShop, planAsk, planRun, shopTail, type RunPlan } from "@/lib/run-plan";
import { shopProblem } from "@/lib/shop";
import { getProjectIndex } from "@/lib/local-context";
import { FREE_PREFIX, buildFreeMessages, freeConfig, runFree } from "@/lib/free-llm";
import { findCatalogModel } from "@/lib/provider-catalog";
import { buildExternalSystem, ProviderError, streamProviderChat } from "@/lib/provider-client";
import { scrubKey } from "@/lib/provider-keys";
import { claudeAnswerer, failure, hasOtherAccount, mayUseExternalProvider, noteAccountError, noteAccountOk, resolveAnswerer } from "@/lib/provider-service";
import { computeCostUsd, providerUsage } from "@/lib/provider-usage";
import { MAIN_ACCOUNT, type EngineSettings } from "@/lib/models";
import { modeOf } from "@/lib/permission-modes";
import { decide } from "@/lib/permissions";
import { keepBefore } from "@/lib/projects/changes";
import { pickOf } from "@/lib/personal";
import type { Limits } from "@/lib/claude-stream";
import type { ProviderFailure } from "@/lib/providers";
import type { ChatMessage, ChatThread, MessageRoute } from "@/lib/types";
import { locale, mark, tr } from "@/lib/i18n";

const MAX_CHAT_CONTENT_LENGTH = 32_000;
const AUTOCOMPACT = ["300000", "400000", "500000", "1000000"];
const pick = (v: unknown, allowed: string[]) => (typeof v === "string" && allowed.includes(v) ? v : null);
// Any other failure: only there so the answer can be asked again.
const OTHER_FAIL: ProviderFailure = { code: "error", provider: "", providerName: "", account: MAIN_ACCOUNT, accountName: "" };
// A new message cuts off the answer ("stop"); the Stop button takes it back ("drop").
const stoppedNote = (signal: AbortSignal, threadId: string) => (signal.reason === "stop" && !loadState().threads.find((t) => t.id === threadId)?.task ? tr("(stopped for your new message)") : tr("(stopped)"));
const NO_AI = mark("No AI is connected yet, so I cannot answer. Connect one first, then press Try again. Your message is saved.");
const CLAUDE_REASONS = {
  auth: mark("Claude is not logged in with this account."),
  limit: mark("The usage limit of this Claude login is reached."),
  credit: mark("No credit left on this Claude login."),
  rate: mark("Too many requests, try again later."),
};

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
}

// Everything claude is started with. A prepared process and the real message must get the same, or it is thrown away.
const engineOpts = (plan: RunPlan, threadId: string, autocompact: unknown) => ({
  threadId,
  account: plan.account,
  model: plan.model,
  effort: plan.effort,
  resume: plan.resume,
  profileArgs: plan.profileArgs,
  autocompact: pick(autocompact, AUTOCOMPACT) ?? undefined,
  incognito: plan.incognito,
  cwd: plan.cwd,
  connectors: plan.connectors,
  custom: plan.custom,
  gitOff: plan.gitOff,
  context: plan.context,
  skills: plan.skills?.prompt,
  keepAwake: (loadState().settings as EngineSettings).keepAwake === true,
});

// Chat opened or typing: start claude before the message is there. Costs no tokens and saves nothing.
async function prepare(threadId: string | undefined, autocompact: unknown) {
  const { threads, bots } = loadState();
  const thread = threads.find((t) => t.id === threadId);
  const pick = pickOf(thread, bots);
  if (!thread || thread.incognito || pick.model.startsWith(FREE_PREFIX)) return;
  const target = resolveAnswerer(pick);
  if (target.kind !== "claude" || !(await getAuthStatus(false, target.account.id)).loggedIn) return;
  const plan = await planRun(thread, "", threads);
  warmClaude({ ...engineOpts(plan, thread.id, autocompact), prompt: "", signal: new AbortController().signal, onEvent: () => {} });
}

// Which model answers, and with which key or login. An external one runs only when the owner picked it and the privacy gate
// allows it. A key or login that is gone fails here: nothing else answers in its place.
async function choose(known: ChatThread | undefined, content: string) {
  const config = freeConfig(process.env);
  const { settings, threads, bots } = loadState();
  const chosen = pickOf(known, bots); // the default of a bot counts too, or Claude would answer in silence
  // A free model or provider that is off or removed counts as Auto.
  const freePick = config && chosen.model.startsWith(FREE_PREFIX) && settings.freeModels.includes(chosen.model.slice(FREE_PREFIX.length)) ? chosen.model.slice(FREE_PREFIX.length) : null;
  let target = resolveAnswerer(chosen);
  let free = false;
  let refused = ""; // what the owner picked and the privacy gate kept on Claude
  const projects = getProjectIndex(); // already under way while the login is checked
  if (freePick !== null || target.kind === "api" || target.kind === "cli") {
    const mayLeave = mayUseExternalProvider({ thread: known, bots, content, projects: await projects, threads });
    if (freePick !== null) free = mayLeave;
    if (!mayLeave) {
      const name = target.kind === "api" ? target.provider.name : target.kind === "cli" ? CLI_NAMES[target.providerId] : "";
      refused = freePick !== null ? tr("kept on Claude, not sent to the free model") : tr("kept on Claude, not sent to {name}", { name });
      if (target.kind !== "claude") target = claudeAnswerer(undefined);
    }
  }
  if (target.kind === "cli" && target.providerId === "opencode-cli" && known?.incognito) {
    target = failure("unreachable", target.providerId, "OpenCode", target.account, tr("OpenCode writes every chat to disk, so it is not used in a private chat. Choose another model."));
  }
  return { config, bots, chosen, freePick, target, free, refused };
}

// ?message=<id>: follow one answer (what was said so far, then live). Without: the answers that are being made.
export async function GET(req: Request) {
  loadState(); // sets the language before the first tr()
  const id = new URL(req.url).searchParams.get("message");
  if (!id) return NextResponse.json({ runs: listRuns() });
  const stream = followRun(id);
  if (!stream) return NextResponse.json({ error: tr("No answer is being made for this message.") }, { status: 404 });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform" }, // no compression: it would hold the deltas back
  });
}

// Saves the message and starts the answer. It answers at once: the answer is followed with GET, so nothing stays open
// that a reload or a closed window could cut off.
export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  let body: { threadId?: string; content?: string; createSideChatTitle?: string; autocompact?: string; warm?: boolean; id?: string; stop?: boolean; messageId?: string; drop?: boolean; retry?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: tr("Invalid JSON.") }, { status: 400 });
  }
  if (body.warm === true) {
    void prepare(body.threadId, body.autocompact).catch(() => {});
    return NextResponse.json({ ok: true });
  }
  if (body.stop === true) return NextResponse.json({ ok: stopRun(String(body.threadId), String(body.messageId), body.drop === true) });
  // retry: the failed answer makes way and the same question is answered again, with the pick the chat has now.
  const retry = typeof body.retry === "string" ? body.retry : null;
  const known = loadState().threads.find((t) => t.id === body.threadId);
  let content = typeof body.content === "string" ? body.content.trim() : "";
  // The page names its message, so a send it has to repeat after a lost connection is not saved twice.
  let messageId = typeof body.id === "string" && /^u-[a-z0-9-]{6,60}$/i.test(body.id) ? body.id : `u-${Date.now()}-${randomUUID().slice(0, 4)}`;
  if (retry !== null) {
    const at = known?.messages.findIndex((m) => m.id === retry && m.role === "assistant" && m.fail) ?? -1;
    const question = at < 0 ? undefined : known!.messages.slice(0, at).findLast((m) => m.role === "user");
    if (!question) return NextResponse.json({ error: tr("There is no failed answer to try again.") }, { status: 404 });
    if (listRuns().some((r) => r.messageId === question.id)) return NextResponse.json({ error: tr("This question is already being answered.") }, { status: 409 });
    content = question.content;
    messageId = question.id;
  } else {
    if (!content) return NextResponse.json({ error: tr("Message content is required.") }, { status: 400 });
    if (content.length > MAX_CHAT_CONTENT_LENGTH) {
      return NextResponse.json({ error: tr("Message exceeds {n} character limit.", { n: MAX_CHAT_CONTENT_LENGTH }) }, { status: 400 });
    }
    if (known?.messages.some((m) => m.id === messageId)) return NextResponse.json({ threadId: known.id, messageId });
  }
  const early = await choose(known, content);
  if (!early.free && early.target.kind === "claude") {
    // Not logged in: look again, so a login of a moment ago counts. Still not: the answer is saved as a failure with the ways on.
    const login = early.target.account.id;
    if (!(await getAuthStatus(false, login)).loggedIn) await getAuthStatus(true, login);
  }

  // Save the user message first: it is never lost, also not while it waits its turn, on Stop or after a crash.
  let repeated = false;
  let removed: ChatMessage | undefined; // the failed answer a retry takes away
  const saved: ChatThread | null = updateState((state) => {
    let thread = state.threads.find((t) => t.id === body.threadId);
    if (retry !== null) {
      const at = thread?.messages.findIndex((m) => m.id === retry && m.fail) ?? -1;
      if (!thread || at < 0) return null;
      [removed] = thread.messages.splice(at, 1);
      thread.updatedAt = mark("Just now");
      return thread;
    }
    if (!thread) {
      // A chat that was closed meanwhile (a private one above all) never comes back as a normal chat.
      if (body.threadId && !body.createSideChatTitle) return null;
      thread = {
        id: body.threadId || `side-${Date.now()}`,
        title: body.createSideChatTitle || mark("New side chat"),
        kind: "side",
        updatedAt: mark("Just now"),
        messages: [],
      };
      state.threads.push(thread);
    }
    if ((repeated = thread.messages.some((m) => m.id === messageId))) return thread;
    thread.messages.push({ id: messageId, role: "user", content, timestamp: nowTimeLabel() });
    thread.updatedAt = mark("Just now");
    thread.at = Date.now();
    return thread;
  });
  if (!saved) return NextResponse.json({ error: tr("This chat no longer exists.") }, { status: 404 });
  const threadId = saved.id;
  if (repeated) return NextResponse.json({ threadId, messageId });

  // Other routes may write state while the answer is being made, so it is added to what is there by then.
  const limits = new Map<string, Limits>(); // per login, saved together with the answer, not with every event
  const saveAnswer = (change: (t: ChatThread) => void) =>
    updateState((state) => {
      for (const [login, l] of limits) {
        if (login === MAIN_ACCOUNT) state.limits = l;
        else (state.accountLimits ??= {})[login] = l;
      }
      const t = state.threads.find((x) => x.id === threadId);
      if (!t) return null;
      change(t);
      t.updatedAt = mark("Just now");
      return t;
    });

  // Messages that wait behind this one are already saved: the answer goes before them.
  const addAnswer = (t: ChatThread, answer: ChatMessage) => {
    const asked = t.messages.findIndex((m) => m.id === messageId);
    const next = asked < 0 ? -1 : t.messages.findIndex((m, i) => i > asked && m.role === "user");
    t.messages.splice(next < 0 ? t.messages.length : next, 0, answer);
  };

  startRun(threadId, messageId, async (send, abort) => {
      const turns: (() => void)[] = [];
      let beat: ReturnType<typeof setInterval> | undefined;
      let apiKey: string | undefined;
      // False when Stop came first. The beat keeps a page that waits from giving up on a silent stream.
      const wait = async (key: string) => {
        if (isBusy(key) && !beat) {
          const queued = () => send({ type: "queued" });
          queued();
          beat = setInterval(queued, 15_000);
        }
        const done = await takeTurn(key, abort.signal);
        if (done) turns.push(done);
        return !!done;
      };
      // Stopped before its turn. the owner pressed Stop on it: that message, and nothing else, leaves the chat.
      const dropped = () => {
        // A retry that is stopped keeps its question and gets the failed answer back, however it was stopped.
        if (!removed && abort.signal.reason !== "drop") return;
        const t = saveAnswer((t) => (removed ? addAnswer(t, removed) : void (t.messages = t.messages.filter((m) => m.id !== messageId))));
        send({ type: "dropped", thread: t, content: removed ? "" : content });
      };
      try {
        // Messages of one chat are answered in order; only Claude also shares one lock between chats, a chat on another
        // model has nothing to do with the processes on this Mac.
        if (!(await wait(`chat:${threadId}`))) return dropped();
        // Read again: the answers before this one, a cleared chat or another model count.
        const fresh = loadState().threads.find((t) => t.id === threadId);
        const at = fresh?.messages.findIndex((m) => m.id === messageId) ?? -1;
        if (!fresh || at < 0) return send({ type: "error", error: tr("This chat was cleared or removed before the message had its turn.") });
        // Not what waits behind it. A failed answer is nothing the assistant said, so no model gets to read it.
        const routedThread: ChatThread = { ...fresh, messages: fresh.messages.slice(0, at + 1).filter((m) => !m.fail) };
        const { config, bots, chosen, freePick, target, free, refused } = await choose(routedThread, content);
        apiKey = target.kind === "api" ? target.key : undefined;
        if (!free && (target.kind === "claude" || target.kind === "cli") && !(await wait("engine"))) return dropped();
        clearInterval(beat);
        const allThreads = loadState().threads;

        // The answer that says why there is none. Nothing about the chat's model, login or session changes.
        const answerFail = (why: ProviderFailure, reason: string, model: string, memory?: string) => {
          // A login that is gone has no name any more: the one it had on an earlier answer.
          const before = why.account === MAIN_ACCOUNT ? "" : fresh.messages.findLast((m) => m.route?.account?.id === why.account)?.route?.account?.name;
          const fail = { ...why, accountName: why.accountName || before || "" };
          const route: MessageRoute = { project: null, profile: "licht", model, by: "regels", note: fail.providerName, account: { id: fail.account, name: fail.accountName } };
          if (fail.code === "auth" || fail.code === "credit") noteAccountError(fail.provider, fail.account, reason);
          const t = saveAnswer((t) => addAnswer(t, { id: `a-${Date.now()}`, role: "assistant", content: reason, timestamp: nowTimeLabel(), route, fail }));
          send({ type: "done", thread: t, memory, route, model, costUsd: null, stopped: false, hud: null });
        };
        if (!free && target.kind === "fail") return answerFail(target.fail, target.reason, chosen.model);
        if (!free && target.kind === "claude" && !(await getAuthStatus(false, target.account.id)).loggedIn) {
          const other = hasOtherAccount(target.account.id);
          return answerFail(failure(other ? "auth" : "none", "claude", "Claude", target.account, "").fail, tr(other ? CLAUDE_REASONS.auth : NO_AI), chosen.model);
        }

        // Only Claude can search here. Another model would make up shops and prices, so it says so instead.
        if ((free || target.kind === "cli" || target.kind === "api") && asksToShop(routedThread, content)) {
          const name = free ? mark("Free models") : target.kind === "cli" ? CLI_NAMES[target.providerId] : target.kind === "api" ? target.provider.name : "";
          const at = !free && "account" in target ? target.account : undefined;
          const fail: ProviderFailure = { code: "search", provider: free ? "free" : (target as { providerId: string }).providerId, providerName: name, account: at?.id ?? MAIN_ACCOUNT, accountName: at?.name ?? "" };
          return answerFail(fail, tr("This model cannot search the web here ({name}). Choose a Claude model for a shopping question.", { name }), chosen.model);
        }

        if (!free && target.kind === "cli") {
          const t0 = Date.now();
          let firstMs: number | null = null;
          const name = CLI_NAMES[target.providerId];
          const system = buildExternalSystem(bots.filter((b) => routedThread.bots?.includes(b.id)));
          let run: Awaited<ReturnType<typeof runCliChat>>;
          try {
            run = await runCliChat({
              cli: target.providerId,
              account: target.account.id,
              model: target.modelId,
              messages: buildFreeMessages(routedThread.messages.slice(0, -1), content, system),
              signal: abort.signal,
              onDelta: (text) => {
                if (firstMs === null) send({ type: "first", ms: (firstMs = Date.now() - t0) });
                send({ type: "delta", text });
              },
            });
          } catch (err) {
            // Only our own words: what the program says can hold part of a key.
            const known = err instanceof CliError ? err : new CliError(tr("{name} did not answer.", { name }), "unreachable");
            return answerFail(failure(known.code, target.providerId, name, target.account, "").fail, known.message, chosen.model);
          }
          if (!run.stopped) noteAccountOk(target.providerId, target.account.id);
          if (run.usage) providerUsage.record(target.providerId, run.usage.in, run.usage.out, null);
          const route = { project: null, profile: "licht" as const, model: chosen.model, by: "regels" as const, note: name, free: !run.stopped, account: target.account };
          const reply = run.stopped ? `${run.text.trim()}\n\n${stoppedNote(abort.signal, threadId)}`.trim() : run.text;
          const t = saveAnswer((t) => addAnswer(t, { id: `a-${Date.now()}`, role: "assistant", content: reply, timestamp: nowTimeLabel(), route }));
          send({
            type: "done",
            thread: t,
            route,
            model: chosen.model,
            costUsd: null,
            stopped: run.stopped,
            hud: { model: chosen.model, effort: null, contextTokens: run.usage ? run.usage.in + run.usage.out : null, contextWindow: null, costUsd: null, warm: false, firstMs },
          });
          return;
        }
        if (!free && target.kind === "api") {
          const { provider, key, providerId, modelId, account } = target;
          const t0 = Date.now();
          let firstMs: number | null = null;
          const system = buildExternalSystem(bots.filter((b) => routedThread.bots?.includes(b.id)));
          const messages = buildFreeMessages(routedThread.messages.slice(0, -1), content, system);
          const catalogModel = findCatalogModel(providerId, modelId);
          let run: Awaited<ReturnType<typeof streamProviderChat>>;
          try {
            run = await streamProviderChat({
            provider,
            key,
            model: modelId,
            messages,
            signal: abort.signal,
            onDelta: (text) => {
              if (firstMs === null) send({ type: "first", ms: (firstMs = Date.now() - t0) });
              send({ type: "delta", text });
            },
          });
          } catch (err) {
            const code = err instanceof ProviderError && err.code !== "redirect" ? err.code : "unreachable";
            const said = scrubKey(err instanceof Error ? err.message : String(err), key);
            return answerFail(failure(code, providerId, provider.name, account, "").fail, said.includes(provider.name) ? said : `${provider.name}: ${said}`, chosen.model);
          }
          if (!run.stopped) noteAccountOk(providerId, account.id);
          const costUsd = run.usage ? computeCostUsd(run.usage.in, run.usage.out, catalogModel ?? undefined) : null;
          if (run.usage && (run.usage.in > 0 || run.usage.out > 0)) {
            providerUsage.record(providerId, run.usage.in, run.usage.out, costUsd);
          }
          const route = {
            project: null,
            profile: "licht" as const,
            model: chosen.model,
            by: "regels" as const,
            note: provider.name,
            free: !run.stopped,
            account,
          };
          const reply = run.stopped ? `${run.text.trim()}\n\n${stoppedNote(abort.signal, threadId)}`.trim() : run.text;
          const t = saveAnswer((t) => addAnswer(t, { id: `a-${Date.now()}`, role: "assistant", content: reply, timestamp: nowTimeLabel(), route }));
          send({
            type: "done",
            thread: t,
            route,
            model: chosen.model,
            costUsd,
            stopped: run.stopped,
            hud: {
              model: chosen.model,
              effort: null,
              contextTokens: run.usage ? run.usage.in + run.usage.out : null,
              contextWindow: catalogModel?.ctx ?? null,
              costUsd,
              warm: false,
              firstMs,
            },
          });
          return;
        }
        if (free && freePick && config) {
          const t0 = Date.now();
          let firstMs: number | null = null;
          const run = await runFree({
            config,
            model: freePick,
            messages: buildFreeMessages(routedThread.messages.slice(0, -1), content),
            signal: abort.signal,
            onDelta: (text) => {
              if (firstMs === null) send({ type: "first", ms: (firstMs = Date.now() - t0) });
              send({ type: "delta", text });
            },
          }).catch((err) => ({ text: `${tr("Error from the free model:")} ${sanitizeErrorMessage(err)}`, servedBy: freePick, stopped: false, failed: true }));
          const ok = !run.stopped && !("failed" in run);
          const route = { project: null, profile: "licht" as const, model: run.servedBy, by: "regels" as const, note: tr("free model"), free: ok };
          const reply = run.stopped ? `${run.text.trim()}\n\n${stoppedNote(abort.signal, threadId)}`.trim() : run.text;
          // thread.route and claudeSessionId stay as they are: the next Claude message goes on where Claude was.
          const t = saveAnswer((t) => addAnswer(t, { id: `a-${Date.now()}`, role: "assistant", content: reply, timestamp: nowTimeLabel(), route, ...("failed" in run && !run.stopped && { fail: OTHER_FAIL }) }));
          send({
            type: "done",
            thread: t,
            route,
            model: run.servedBy,
            costUsd: null,
            stopped: run.stopped,
            hud: { model: run.servedBy, effort: null, contextTokens: null, contextWindow: null, costUsd: null, warm: false, firstMs },
          });
          return;
        }
        const account = target.kind === "claude" ? target.account : undefined;
        const plan = await planRun(routedThread, content, allThreads);
        const t0 = Date.now();
        let firstMs: number | null = null;
        const handlers = (p: RunPlan): Pick<RunOpts, "signal" | "onActivity" | "onEvent" | "onPermission" | "onBlocked"> => ({
          signal: abort.signal,
          onActivity: (text, sub) => send({ type: "activity", text, ...(sub && { sub }) }),
          onEvent: (ev) => {
            if (ev.kind === "delta") {
              if (firstMs === null) {
                firstMs = Date.now() - t0;
                send({ type: "first", ms: firstMs });
              }
              send({ type: "delta", text: ev.text });
            }
            if (ev.kind === "limits" && (ev.limits.fiveHour || ev.limits.sevenDay)) {
              limits.set(p.account, ev.limits);
              send({ type: "limits", limits: ev.limits, account: p.account });
            }
          },
          onPermission: (req) => {
            const problem = p.shop ? shopProblem(req.toolName, req.input, loadState().me.name) : null;
            if (problem) return Promise.resolve({ allow: false, message: problem });
            const now = loadState().threads.find((t) => t.id === threadId); // a mode changed halfway counts at once
            const mode = modeOf(now);
            // While shopping every page still asks first.
            const rule = decide({ mode: p.shop && mode === "bypass" ? "fullAccess" : mode, ...req, rule: p.toolRule(req.toolName) });
            // Accept edits and Auto show no card, so what the file was is kept here, before the edit.
            const edited = /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(req.toolName) ? (req.input.file_path ?? req.input.notebook_path) : null;
            if (typeof edited === "string" && rule !== "deny" && now?.codeSince && !now.incognito) keepBefore(threadId, path.resolve(req.cwd, edited));
            if (rule === "allow") return Promise.resolve({ allow: true, message: "" });
            if (rule === "deny") return Promise.resolve({ allow: false, message: "This tool is off in OpenHarness." });
            const answer = approvals.ask({
              threadId,
              ...req,
              signal: abort.signal,
              ...(routedThread.task && { taskId: routedThread.task }),
              onCreate: (approval, message) => send({ type: "approval", approval, message }),
              onSettle: (approval) => send({ type: "approval_update", approval }),
            });
            // What runs is what the card showed, unless the app was switched off while the card was open.
            return answer.then((v) => (v.allow && p.toolRule(req.toolName) === "deny" ? { allow: false, message: "This tool is off in OpenHarness." } : { input: req.input, ...v }));
          },
          onBlocked: (req) => {
            const { approval, message } = approvals.block({ threadId, toolName: req.toolName, input: req.input, reason: req.reason });
            send({ type: "approval", approval, message });
          },
        });
        const before = routedThread.messages.slice(0, -1);
        const said = () => replayText(plan.shop ? shopTail(before) : before);
        // Its own process: the one that waits for this chat has read the memory.
        const ask = { ...engineOpts(plan, plan.shop ? `${threadId}:ask:shop` : threadId, body.autocompact), prompt: content, ...handlers(plan) };
        // The chat moved to another folder (its project now keeps the global memory out): a new session gets the chat itself.
        const moved = !plan.resume && !!routedThread.claudeSessionId;
        let run = await runClaude({ ...ask, ...((plan.incognito || moved) && { replay: said() }) });
        // The transcript was cleaned up or removed: start a new one and tell it what was said.
        if (run.isError && !run.stopped && plan.resume && /no conversation found/i.test(run.errorDetail ?? "")) run = await runClaude({ ...ask, resume: null, replay: said() });
        // One bot may ask one other bot one question. The asked one runs with its own prompt and connectors only,
        // and its answer is not parsed again.
        const wanted = !run.stopped && !run.isError && plan.others?.length ? parseHandoff(run.text, plan.others.map((b) => b.name)) : null;
        if (wanted) {
          const bot = plan.others!.find((b) => b.name === wanted.name)!;
          send({ type: "activity", text: tr("Asking {name}", { name: bot.name }) });
          send({ type: "delta", text: "\n\n" });
          const asked = await planAsk(routedThread, bot, wanted.question);
          const login = claudeAnswerer(asked.account);
          const answer = login.kind === "fail" ? null : await runClaude({ ...engineOpts(asked, `${threadId}:ask:${bot.id}`, body.autocompact), prompt: wanted.question, ...handlers(asked) });
          const reply = !answer ? tr("(no answer: {reason})", { reason: (login as { reason: string }).reason }) : answer.isError || !answer.text.trim() ? tr("(no answer)") : answer.text.trim();
          run.text = [wanted.rest, `Asked @${bot.name}: ${wanted.question}`, `@${bot.name}: ${reply}`].filter(Boolean).join("\n\n");
          run.stopped = answer?.stopped ?? false;
          if (answer && answer.costUsd !== null) run.costUsd = (run.costUsd ?? 0) + answer.costUsd;
        }
        abort.abort(); // the engine is gone: a card it still waited on expires now, not after the timeout

        const broke = !run.stopped && run.isError ? claudeFailure(run.errorDetail ?? "", run.apiStatus, run.limited) : null;
        if (broke && account) return answerFail(failure(broke, "claude", "Claude", account, "").fail, tr(CLAUDE_REASONS[broke]), run.model || plan.model, plan.memory);
        if (account && !run.stopped && !run.isError) noteAccountOk("claude", account.id);

        const stopNote = run.stalled
          ? tr("(stopped: no sign of life for 90 seconds, maybe a file that is only in iCloud is stuck)")
          : stoppedNote(abort.signal, threadId);
        const reply = run.stopped
          ? `${run.text.trim()}${run.text.trim() ? "\n\n" : ""}${stopNote}`
          : run.isError
            ? `${tr("Error from the local engine:")} ${scrubConnectors(run.errorDetail || tr("unknown error"))}`
            : run.text;
        const route = { project: plan.route.project, profile: plan.route.profile, model: run.model || plan.model, by: plan.route.by, auto: plan.auto, skills: plan.skills?.names.length ? plan.skills.names : undefined, note: [plan.note, refused].filter(Boolean).join(" · ") || undefined, account, ...(plan.shop && { shop: true as const }) };
        const aiMsg: ChatMessage = { id: `a-${Date.now()}`, role: "assistant", content: reply, timestamp: nowTimeLabel(), route, ...(!run.stopped && run.isError && { fail: OTHER_FAIL }) };

        const t = saveAnswer((t) => {
          addAnswer(t, aiMsg);
          if (plan.shop) return; // the chat keeps its own session, route and context
          // A stopped or failed answer reports no context: the last known one stays.
          if (run.contextTokens) t.hud = { model: run.model || plan.model, effort: plan.effort, contextTokens: run.contextTokens, contextWindow: run.contextWindow ?? t.hud?.contextWindow ?? null, costUsd: run.costUsd, warm: run.warm, firstMs };
          t.route = { ...plan.route, cwd: plan.cwd, at: Date.now() }; // the Auto choice, also when the owner picked another model
          const same = (t.claudeAccount ?? MAIN_ACCOUNT) === plan.account;
          if (!t.incognito && run.sessionId && !run.isError) {
            t.claudeSessionId = run.sessionId;
            if (plan.account === MAIN_ACCOUNT) delete t.claudeAccount;
            else t.claudeAccount = plan.account;
          } else if (t.incognito || (same && (!plan.resume || /no conversation found/i.test(run.errorDetail ?? "")))) {
            // A new route never resumes the old session, and claude removes old sessions after a while. The session of
            // another login stays: this one failed, not that one.
            delete t.claudeSessionId;
            delete t.claudeAccount;
          }
        });
        send({
          type: "done",
          thread: t,
          memory: plan.memory,
          route,
          model: run.model,
          costUsd: run.costUsd,
          stopped: run.stopped,
          hud: {
            model: run.model || plan.model,
            effort: plan.effort,
            contextTokens: run.contextTokens,
            contextWindow: run.contextWindow,
            costUsd: run.costUsd,
            warm: run.warm,
            firstMs,
          },
        });
      } catch (err) {
        const error = scrubKey(scrubConnectors(err instanceof Error ? err.message : String(err)), apiKey);
        // Saved as the answer: nobody may be looking.
        const stopped = abort.signal.reason === "stop" || abort.signal.reason === "drop";
        const t = saveAnswer((t) => addAnswer(t, { id: `a-${Date.now()}`, role: "assistant", content: stopped ? stoppedNote(abort.signal, threadId) : `${tr("Error from the local engine:")} ${error}`, timestamp: nowTimeLabel(), ...(!stopped && { fail: OTHER_FAIL }) }));
        send({ type: "error", error, thread: t });
      } finally {
        clearInterval(beat);
        for (const done of turns.reverse()) done();
      }
  });

  return NextResponse.json({ threadId, messageId });
}
