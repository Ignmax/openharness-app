import de from "./i18n/de.ts";
import es from "./i18n/es.ts";
import fr from "./i18n/fr.ts";
import nl from "./i18n/nl.ts";

// The interface in five languages. The English text is the key, so English needs no list and is what you see when a
// translation is missing. tests/i18n.test.mjs reads the code for every tr("…"), trn("…", "…") and mark("…").
export const LANGS = [["en", "English"], ["nl", "Nederlands"], ["de", "Deutsch"], ["fr", "Français"], ["es", "Español"]] as const;
export type Lang = (typeof LANGS)[number][0];
export const isLang = (v: unknown): v is Lang => LANGS.some(([id]) => id === v);

const DICTS: Partial<Record<Lang, Record<string, string>>> = { nl, de, fr, es };
// One language for the whole app and its one user. On globalThis, because the server bundles this file more than once.
const at = globalThis as { __ohLang?: Lang };
export const lang = (): Lang => at.__ohLang ?? "en";
export const setLang = (v: unknown) => void (at.__ohLang = isLang(v) ? v : "en");
// For dates and times. English stays day before month.
export const locale = () => (lang() === "en" ? "en-GB" : lang());

type Vars = Record<string, string | number>;
const fill = (text: string, vars?: Vars) => (vars ? text.replace(/\{(\w+)\}/g, (all, k) => (k in vars ? String(vars[k]) : all)) : text);

export const tr = (text: string, vars?: Vars) => fill(DICTS[lang()]?.[text] ?? text, vars);
// "{n} file" and "{n} files": one = 1, and in French also 0.
export const trn = (n: number, one: string, other: string, vars?: Vars) => tr(new Intl.PluralRules(lang()).select(n) === "one" ? one : other, { n, ...vars });
// For a text in a constant: shown later with tr(constant).
export const mark = <T extends string>(text: T): T => text;
