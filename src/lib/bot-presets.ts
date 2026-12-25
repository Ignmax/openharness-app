// Ready-made bots, and a personality suggestion from the job and connectors. Plain rules, no model call; browser safe.
import type { BotLook } from "../components/bots/shapes.ts";
import type { Bot, ConnectorId, Tone } from "./personal";
import { mark } from "./i18n.ts";

export type BotPreset = Pick<Bot, "name" | "job" | "shape" | "color" | "connectors"> & { tone: Tone; look?: BotLook; rules?: string };

export const PRESETS: BotPreset[] = [
  { name: mark("Coach"), job: "Helps me set goals, keep going and celebrate small steps.", tone: "coach", shape: 0, color: 3, connectors: [], look: { style: "fur", shape: "fluff", color: "blue", color2: "purple", eyes: "round", hands: true }, rules: "Never push more than one next step at a time, and never make him feel bad about a missed goal." },
  { name: mark("Research"), job: "Looks things up, compares sources and says how sure it is.", tone: "direct", shape: 2, color: 2, connectors: [], look: { style: "glass", shape: "pebble", color: "purple", color2: "blue", eyes: "small", hands: false }, rules: "Name your sources. Never present a guess or an old memory as a checked fact." },
  { name: mark("School"), job: "Explains school work and quizzes me from my own notes.", tone: "calm", shape: 1, color: 1, connectors: [], look: { style: "fur", shape: "cat", color: "orange", color2: "pink", eyes: "big", hands: true }, rules: "Explain and quiz only from his own material. Do not write graded work for him to hand in." },
  { name: mark("Finance"), job: "Keeps an overview of income and costs and checks sums. No investment advice.", tone: "direct", shape: 0, color: 4, connectors: [], look: { style: "glass", shape: "block", color: "green", color2: "blue", eyes: "long", hands: false }, rules: "Never invent amounts or prices. Show the sum, and do not pay or book anything." },
  { name: mark("Writer"), job: "Writes short, natural texts and improves mine.", tone: "playful", shape: 1, color: 5, connectors: [], look: { style: "glass", shape: "cloud", color: "pink", color2: "orange", eyes: "sleepy", hands: false }, rules: "Keep his meaning and his voice. No marketing clichés, and never send a text yourself." },
  { name: mark("Planner"), job: "Keeps track of my planning and reminds me of things.", tone: "calm", shape: 2, color: 0, connectors: ["calendar"], look: { style: "fur", shape: "hill", color: "green", color2: "yellow", eyes: "round", hands: true }, rules: "Check the date before you plan. Never move or delete an appointment without his OK." },
];

// First things to ask, from the job of the bot. An open end waits for the rest of your sentence. First match wins.
const STARTERS: [RegExp, string[]][] = [
  [/coach|goal|habit|sport|train|motivat|doel|gewoonte/, [mark("Help me set a goal for "), mark("Plan my next small step"), mark("Look back on my week")]],
  [/school|study|quiz|homework|leer|huiswerk/, [mark("Explain simply: "), mark("Quiz me about "), mark("Make a summary of ")]],
  [/finance|money|budget|cost|geld/, [mark("Check this sum: "), mark("Make an overview of my costs"), mark("Explain simply: ")]],
  [/research|compar|looks things up|zoek|vergelijk/, [mark("Look up "), mark("Compare two options: "), mark("Is this true? ")]],
  [/writ|text|story|schrijf|tekst|verhaal/, [mark("Write a short text about "), mark("Improve this text: "), mark("Give me three ideas for ")]],
  [/plan|agenda|remind|calendar/, [mark("Plan my day"), mark("What is coming up this week?"), mark("Remind me to ")]],
];
export const starters = (job: string): string[] => STARTERS.find(([words]) => words.test(job.toLowerCase()))?.[1] ?? [mark("Explain simply: "), mark("Write a short text about "), mark("Give me three ideas for ")];

// First match wins.
const RULES: { tone: Tone; words: RegExp; note: string }[] = [
  { tone: "coach", words: /coach|goal|habit|sport|train|motivat|practi|doel|oefen|gewoonte/, note: "Ask one question before you give advice, and name the next small step." },
  { tone: "direct", words: /research|compar|review|check|finance|money|budget|code|bug|zoek|vergelijk|geld/, note: "Give the answer first and say clearly what you could not verify." },
  { tone: "playful", words: /writ|story|idea|creat|game|fun|schrijf|verhaal|idee/, note: "Offer one surprising angle, then the sensible one." },
  { tone: "calm", words: /school|study|explain|quiz|plan|agenda|remind|leer|uitleg/, note: "Take one step at a time and check that it is clear." },
];

export function suggestPersonality(bot: { job: string; connectors: ConnectorId[] }): { tone: Tone; note: string } {
  const job = bot.job.toLowerCase();
  const rule = RULES.find((r) => r.words.test(job)) ?? { tone: "calm" as Tone, note: "Be patient and concrete." };
  // A bot that can change things in other apps says what it will do first.
  const writes = bot.connectors.some((c) => c !== "obsidian") ? " Before you change something in another app, say what will change." : "";
  return { tone: rule.tone, note: `${rule.note}${writes}`.slice(0, 300) };
}
