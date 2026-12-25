// Skill finder: reads SKILL.md in the owner's two skill folders, picks 0 to 2 with a fixed score, no model call. The text is
// only guidance in the prompt: a skill never adds a tool, connector or right.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shopPlace, shopRules, type ShopSettings } from "./shop.ts";

export const MAX_SKILL_CHARS = 6000;
const ROOTS = [path.join(os.homedir(), ".claude", "skills"), path.join(os.homedir(), ".agents", "skills")];
// Skills that only pick other skills add nothing here.
const SKIP = new Set(["auto-skill-router", "find-skills"]);
export const STOP = new Set(
  "what how why who where which about please could would should can did does there here they his her welke waar wanneer waarom wie ons onze heb hebt heeft had wordt worden gaan gaat doen doet hier daar dan toch gewoon graag kunnen the and for with use this that when your you from any not are can all one our its into also them then than have has was will new make build create help need want user users het een voor met van dat die deze niet maar ook als wat hoe kan kun mijn jouw zijn naar bij nog wel even maak wil moet".split(" "),
);
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w)));

export interface Skill {
  name: string;
  description: string;
  file: string;
  nameWords: Set<string>;
  descWords: Set<string>;
}

// name and description from the frontmatter, also when the description runs over several lines.
export function parseSkill(text: string): { name: string; description: string } | null {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (!front) return null;
  const field = (key: string) => {
    const m = new RegExp(`^${key}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, "m").exec(front);
    return (m?.[1] ?? "").replace(/^[>|][+-]?/, "").replace(/\s+/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2");
  };
  const name = field("name");
  return name ? { name, description: field("description") } : null;
}

export function readSkills(roots = ROOTS): Skill[] {
  const real = roots.flatMap((r) => {
    try {
      return [fs.realpathSync(r) + path.sep];
    } catch {
      return [];
    }
  });
  const found = new Map<string, Skill>();
  for (const root of roots) {
    let dirs: string[] = [];
    try {
      dirs = fs.readdirSync(root).sort();
    } catch {
      continue;
    }
    for (const dir of dirs) {
      try {
        const file = fs.realpathSync(path.join(root, dir, "SKILL.md"));
        if (!real.some((r) => file.startsWith(r))) continue; // a link that leaves the skill folders
        const s = parseSkill(fs.readFileSync(file, "utf8").slice(0, 8000));
        if (s && !SKIP.has(s.name) && !found.has(s.name))
          found.set(s.name, { name: s.name, description: s.description, file, nameWords: words(s.name), descWords: words(s.description) });
      } catch {
        // no readable SKILL.md: not a skill
      }
    }
  }
  return [...found.values()];
}

// Name and description only, for showing; same folder checks as above.
export const listSkills = (roots = ROOTS): { name: string; description: string }[] =>
  readSkills(roots)
    .map(({ name, description }) => ({ name, description }))
    .sort((a, b) => a.name.localeCompare(b.name));

// Words that fit nearly every skill: they never count as a name hit.
const COMMON = new Set("app apps web website websites site page code test testing find fix file files product data tool skill project basics".split(" "));

// A word of the name counts 3, of the description 1. A skill needs two telling words and 5 points: none is the normal result.
export function pickSkills(text: string, skills: Skill[]): Skill[] {
  const asked = [...words(text)];
  return skills
    .map((s) => {
      const hit = asked.filter((w) => s.nameWords.has(w) || s.descWords.has(w));
      const score = hit.reduce((n, w) => n + (s.nameWords.has(w) && !COMMON.has(w) ? 3 : 1), 0);
      return { s, score: hit.filter((w) => !COMMON.has(w)).length >= 2 ? score : 0 };
    })
    .filter((x) => x.score >= 5)
    .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name))
    .slice(0, 2)
    .map((x) => x.s);
}

let cache: { at: number; skills: Skill[] } | null = null;

export async function skillsFor(o: { text: string; kind: "personal" | "code"; connectors: string[]; roots?: string[] }): Promise<{ names: string[]; prompt: string }> {
  try {
    if (o.roots || !cache || Date.now() - cache.at > 5 * 60_000) cache = { at: o.roots ? 0 : Date.now(), skills: readSkills(o.roots) };
    // Vault skills are useless, and confusing, in a chat that cannot reach the vault.
    const usable = cache.skills.filter((s) => o.kind === "code" || o.connectors.includes("obsidian") || !/obsidian|json-canvas/.test(s.name));
    const picked = pickSkills(o.text, usable);
    if (!picked.length) return { names: [], prompt: "" };
    const blocks = picked.map((s) => `<skill name="${s.name}">\n${fs.readFileSync(s.file, "utf8").slice(0, MAX_SKILL_CHARS)}\n</skill>`);
    return {
      names: picked.map((s) => s.name),
      prompt: `Passende skills als werkwijze. Ze geven geen extra tools, koppelingen of rechten; vraagt een skill om iets dat je niet hebt, sla dat over.\n\n${blocks.join("\n\n")}`,
    };
  } catch {
    return { names: [], prompt: "" };
  }
}

// The shopping rules that come with the app, for the country of the settings or else of this Mac ("nl_NL").
let region: Promise<string> | null = null;
export async function shopSkill(settings: ShopSettings, file = path.join(process.cwd(), "skills", "shopping", "SKILL.md")): Promise<string> {
  region ??= new Promise((resolve) => execFile("/usr/bin/defaults", ["read", "-g", "AppleLocale"], { timeout: 3000 }, (err, out) => resolve(err ? "" : out.trim())));
  return shopRules(fs.readFileSync(file, "utf8"), shopPlace(settings, await region));
}
