// Auto: which model answers a message. Fixed rules only, no model call, so the same message always gives the same choice.
import type { Effort, ModelId } from "./models";
import { mark } from "./i18n.ts";

export interface AutoChoice {
  model: ModelId;
  effort: Effort;
  reason: string; // two to four words, shown under the answer
}
export interface AutoInput {
  kind: "personal" | "code";
  text: string;
  connectors: string[]; // switched on for this chat
}

// Lower case, no accents, single spaces, one space at both ends: " maak een plan "
export function normalize(s: string): string {
  const t = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return ` ${t} `;
}

const OPUS = /\bopus\b/;
const BRAINSTORM = /\b(brainstorm\w*|bedenk|verzin|ideeen|ideas?|creatief|creative|concepten|slogans?|namen voor|names for)\b/;
const REFERENCE = /\b(voorbeeld|referentie|reference|screenshots?|filmpje|mockup|figma|1 op 1|precies zoals|just like)\b/;
const VISUAL = /\b(3d|animaties?|animations?|ui|ux|hero|landingspagina|landing page|design|ontwerp|redesign|layout|styling)\b/;
const HEAVY = /\b(refactor\w*|herschrijf|herschrijven|rewrite|architectuur|architecture|redesign|vanaf nul|from scratch|helemaal opnieuw|zit vast|vastgelopen|loopt vast|stuck|migratie|migrate|migration|3d|race condition|geheugenlek|memory leak)\b/;
const LONG_WORK = /\b(schrijf|write|verslag|essay|werkstuk|samenvatting|summary|vergelijk|compare|analyseer|analyse|analyze|onderzoek|research|stap voor stap|step by step|leg uit|explain|overhoor|quiz|plan)\b/;
const DAILY = /\b(agenda|calendar|afspraak|afspraken|appointments?|rooster|schedule|herinner\w*|remind\w*|mail|mails|email|emails|e mail|inbox)\b/;
// Reading these costs little: a list of events or mails. Mail has no connector yet; the id is ready for it.
const SIMPLE = new Set(["calendar", "mail"]);
const SHORT = 160;

export function autoRoute({ kind, text, connectors }: AutoInput): AutoChoice {
  const t = normalize(text);
  if (OPUS.test(t)) return { model: "claude-opus-5-6", effort: "high", reason: mark("you asked for Opus") };
  const reference = REFERENCE.test(t);
  if (kind === "code") {
    if (HEAVY.test(t)) return { model: "claude-opus-5-6", effort: "high", reason: mark("heavy build") };
    if (reference && VISUAL.test(t)) return { model: "claude-opus-5-6", effort: "high", reason: mark("design with reference") };
  }
  if (BRAINSTORM.test(t) && !reference) return { model: "claude-opus-5-5", effort: "medium", reason: mark("open brainstorm") };
  if (kind === "code") return { model: "claude-sonnet-5-6", effort: "medium", reason: mark("standard build") };
  const simple = connectors.every((c) => SIMPLE.has(c));
  if (simple && text.length <= SHORT && !LONG_WORK.test(t)) return { model: "claude-sonnet-5-6", effort: "low", reason: DAILY.test(t) ? mark("calendar or mail") : mark("short question") };
  return { model: "claude-sonnet-5-6", effort: "medium", reason: mark("normal chat") };
}

const STEPS = ["claude-sonnet-5-6 low", "claude-sonnet-5-6 medium", "claude-opus-5-5 medium", "claude-opus-5-6 high"];
const step = (c: { model: string; effort: string }) => STEPS.indexOf(`${c.model} ${c.effort}`);
const CACHE_MS = 60 * 60 * 1000;
// Another model or effort restarts claude and reads the whole chat again, so a running topic only ever goes up.
// After an hour of silence that memory is cold anyway and the choice starts over.
export function settle<T extends AutoChoice>(next: T, prev: { model: string; effort: string; reason: string; at?: number } | undefined, now: number): T {
  if (!prev || now - (prev.at ?? 0) > CACHE_MS || step(prev) <= step(next)) return next;
  return { ...next, model: prev.model as ModelId, effort: prev.effort as Effort, reason: mark("same topic") };
}

// What Auto does with a message, before it is sent: the chat bar shows this. The same steps as run-plan.ts takes.
export function autoNext(o: { text: string; connectors: string[]; prev?: { model: string; effort: string; reason: string; at?: number }; limits?: Parameters<typeof usageSwitch>[1]; autoSwitch?: boolean }, now: number): AutoChoice {
  const next = settle(autoRoute({ kind: "personal", text: o.text, connectors: o.connectors }), o.prev, now);
  return o.autoSwitch === false ? next : usageSwitch(next, o.limits, now);
}

// Plan almost used up: an Auto choice goes one Claude model down, with the reason shown. Never to another provider,
// and never for a model the owner picked himself.
type Window = { utilization: number; resetsAt: number | null } | null;
const NEAR = 0.9;
export function usageSwitch<T extends { model: string; effort: string; reason: string }>(c: T, limits: { fiveHour: Window; sevenDay: Window } | null | undefined, now: number): T {
  const used = Math.max(0, ...[limits?.fiveHour, limits?.sevenDay].map((w) => (w && (w.resetsAt === null || w.resetsAt * 1000 > now) ? w.utilization : 0)));
  if (used < NEAR) return c;
  const model = c.model.startsWith("claude-opus") ? "claude-sonnet-5-6" : "claude-haiku-5-5";
  return { ...c, model, effort: "medium", reason: `plan ${Math.round(used * 100)}% used` };
}
