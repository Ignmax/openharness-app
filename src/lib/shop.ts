// Shopping questions in a personal chat. No "@/" imports and nothing of Node, so the settings page and node --test can load it.
// Such a question runs apart from the chat (run-plan.ts): without memory, notes, apps or earlier messages, so a search
// cannot carry them.

// The countries of the settings page: [region, name, currency].
import { mark } from "./i18n.ts";
export const SHOP_COUNTRIES = [
  ["AT", mark("Austria"), "EUR"], ["AU", mark("Australia"), "AUD"], ["BE", mark("Belgium"), "EUR"], ["CA", mark("Canada"), "CAD"], ["CH", mark("Switzerland"), "CHF"],
  ["DE", mark("Germany"), "EUR"], ["DK", mark("Denmark"), "DKK"], ["ES", mark("Spain"), "EUR"], ["FI", mark("Finland"), "EUR"], ["FR", mark("France"), "EUR"],
  ["GB", mark("United Kingdom"), "GBP"], ["IE", mark("Ireland"), "EUR"], ["IT", mark("Italy"), "EUR"], ["LU", mark("Luxembourg"), "EUR"], ["MX", mark("Mexico"), "MXN"],
  ["NL", mark("Netherlands"), "EUR"], ["NO", mark("Norway"), "NOK"], ["PL", mark("Poland"), "PLN"], ["PT", mark("Portugal"), "EUR"], ["SE", mark("Sweden"), "SEK"], ["US", mark("United States"), "USD"],
] as const;
export const SHOP_CURRENCIES: string[] = [...new Set(SHOP_COUNTRIES.map((c) => c[2]))].sort();

export interface ShopSettings {
  shopCountry?: string;
  shopCurrency?: string;
}
// What is not set follows the region of the Mac ("nl_NL" or "nl-NL"); an unknown one stays unknown, so the bot asks.
export function shopPlace(s: ShopSettings, region = ""): { country: string; currency: string } {
  const code = s.shopCountry || /[_-]([A-Z]{2})\b/.exec(region)?.[1];
  const c = SHOP_COUNTRIES.find((x) => x[0] === code);
  return { country: c?.[1] ?? "", currency: s.shopCurrency || c?.[2] || "" };
}
export const shopRules = (skill: string, p: { country: string; currency: string }) =>
  skill
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replaceAll("{country}", p.country || "an unknown country (ask which one first)")
    .replaceAll("{currency}", p.currency || "the currency of that country");

const PRICE = /(€|\$|£)\s?\d|\d\s?(€|\$|£)|\d+\s?(euro'?s?|eur|dollars?|usd|pounds?|gbp|chf|francs?|kronor|kroner|zł)(?![\p{L}])/iu;
const w = (list: string) => new RegExp(`(?<![\\p{L}])(${list})(?![\\p{L}])`, "iu");
const FIND = w("zoek|vind|vergelijk|raad|aanraden|aanrader|tip|tips|beste|goede|find|search|compare|recommend|best|good|such|suche|finde|vergleiche|empfiehl|empfehle|empfehlen|beste[rsn]?|gute[rsn]?|cherche|trouve|compare[rz]?|recommande[rz]?|meilleure?s?|bonne?s?|busca|buscar|encuentra|compara|recomienda|recomiendas|mejor|mejores|buen[ao]?s?");
const BUY = w("kopen|koop|koopadvies|aanschaffen|bestellen|buy|buying|purchase|kaufen|kaufberatung|acheter|achat|comprar|compra");
const WANT = w("welke|wat voor|waar|wil|zou|moet|zoek|which|what|where|want|should|looking|need|welche[rsn]?|was für|wo|will|möchte|soll|quel(le)?s?|où|veux|voudrais|dois|qué|cuál|cuáles|dónde|quiero|debería");
// Asks for something of the person or for something else than a product: stays a normal answer.
const OWN = w("notities?|notes?|vault|obsidian|agenda|calendar|mail|e-mail|email|geheugen|memory|herinner|remind|onthoud|remember|factuur|invoice|offerte|quote|verkoop|verkopen|sell|selling|website|code|notizen|kalender|erinnere|rechnung|verkaufen|notas|calendario|factura|vender|facture|vendre|rappelle");
const AGAIN = w("goedkoper|duurder|andere|ander|alternatief|alternatieven|cheaper|other|others|alternatives?|billiger|günstiger|andere[rsn]?|moins cher|autres?|más barato|otros?|otras?");

// `after`: "asked" when the last shopping answer ended with a question, so a short reply is the answer to it; else whether the last answer in this chat was a shopping answer, so a short "and under 50 euros?" belongs to it.
export function isShopping(text: string, after: boolean | "asked" = false): boolean {
  const t = text.trim();
  if (!t || t.length > 600 || OWN.test(t)) return false;
  if (after === "asked" && t.length < 120) return true;
  if (after && t.length < 120 && (PRICE.test(t) || AGAIN.test(t))) return true;
  return (FIND.test(t) && PRICE.test(t)) || (BUY.test(t) && (WANT.test(t) || FIND.test(t)));
}

// Claude Code puts the e-mail address of the login in front of every run, so what goes out is checked here, not only asked
// for in the prompt. Opening a page is a plain GET without cookies; an address that would fill a cart or order is refused.
const ORDER = /(^|[/_.-])(cart|basket|bag|checkout|order|orders|winkelwagen|winkelmand|bestellen|afrekenen|warenkorb|kasse|panier|commande|carrito|cesta|pedido)([/_.-]|$)/i;
export function shopProblem(toolName: string, input: Record<string, unknown>, name = ""): string | null {
  const full = name.trim().toLowerCase();
  const personal = (t: string) => /[^\s/@]+(@|%40)[^\s/@]+\.[a-z]{2,}/i.test(t) || (full.includes(" ") && t.toLowerCase().replace(/[+_-]|%20/g, " ").includes(full));
  if (toolName === "WebSearch") {
    const q = typeof input.query === "string" ? input.query : "";
    if (!q.trim() || q.length > 160) return "A search is 1 to 160 characters.";
    return personal(q) ? "A search must not hold anything about the user." : null;
  }
  if (toolName === "WebFetch") {
    const url = typeof input.url === "string" && URL.canParse(input.url) ? new URL(input.url) : null;
    if (!url) return "This is not a web address.";
    if (personal(url.href)) return "An address must not hold anything about the user.";
    return ORDER.test(url.pathname) || /add[-_]?to[-_]?cart/i.test(url.search) ? "Carts and orders are off in OpenHarness." : null;
  }
  return null;
}
