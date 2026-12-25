import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { isShopping, shopProblem, shopPlace, shopRules } from "../src/lib/shop.ts";

test("a buying question is seen in five languages", () => {
  for (const q of ["zoek een goede koptelefoon onder 100 euro", "Welke laptop moet ik kopen voor school?", "find good headphones under $100", "Which phone should I buy?", "Suche gute Kopfhörer unter 100 €", "Welchen Laptop soll ich kaufen?", "Trouve un bon casque à moins de 100 euros", "Quel vélo acheter ?", "Busca unos buenos auriculares por menos de 100 €", "¿Qué móvil debería comprar?"]) assert.equal(isShopping(q), true, q);
});
test("other questions keep their normal answer", () => {
  for (const q of ["", "wat is de hoofdstad van Spanje?", "zoek in mijn notities wat de koptelefoon van 100 euro was", "Leg uit wat inflatie is", "Hoeveel is 20% van 100 euro?", "schrijf een offerte van 500 euro voor een goede klant", "ik heb gisteren een fiets gekocht", "Welke website moet ik kopen van een klant voor 100 euro?", "remind me to buy milk", "goedkoper"]) assert.equal(isShopping(q), false, q);
});
test("a short follow-up belongs to the shopping answer before it", () => {
  assert.equal(isShopping("en onder 50 euro?", true), true);
  assert.equal(isShopping("heb je iets goedkoper?", true), true);
  assert.equal(isShopping("dankjewel!", true), false);
});
test("country and currency: the setting first, then the Mac, else unknown", () => {
  assert.deepEqual(shopPlace({}, "nl_NL"), { country: "Netherlands", currency: "EUR" });
  assert.deepEqual(shopPlace({ shopCountry: "US" }, "nl_NL"), { country: "United States", currency: "USD" });
  assert.deepEqual(shopPlace({ shopCountry: "CH", shopCurrency: "EUR" }), { country: "Switzerland", currency: "EUR" });
  assert.deepEqual(shopPlace({}, "en"), { country: "", currency: "" });
});
test("the rules in the app are filled in and fixed on no country", () => {
  const file = fs.readFileSync(new URL("../skills/shopping/SKILL.md", import.meta.url), "utf8");
  assert.doesNotMatch(file, /Netherlands|Nederland|\bEUR\b|21%/);
  const text = shopRules(file, { country: "Spain", currency: "EUR" });
  assert.doesNotMatch(text, /[{}]|^---/);
  assert.match(text, /lives in Spain and pays in EUR/);
  assert.match(shopRules(file, { country: "", currency: "" }), /ask which one first/);
});
test("a search or address never carries who you are, and a cart is never opened", () => {
  const search = (query) => shopProblem("WebSearch", { query }, "Jan Jansen");
  const open = (url) => shopProblem("WebFetch", { url }, "Jan Jansen");
  assert.equal(search("best headphones under 100 euro Netherlands"), null);
  for (const q of ["headphones someone@example.com", "someone%40example.com", "headphones for jan jansen", "x".repeat(161), "", undefined]) assert.ok(search(q), String(q));
  assert.equal(open("https://shop.example/product/bordered-headphones-123"), null);
  assert.equal(open("https://shop.example/c/order-of-the-phoenix"), "Carts and orders are off in OpenHarness.");
  for (const u of ["https://shop.example/cart/add?id=1", "https://shop.example/nl/winkelwagen", "https://shop.example/p/1?add-to-cart=12", "https://shop.example/checkout", "https://shop.example/?u=someone@example.com", "https://shop.example/?q=jan+jansen", "nonsense"]) assert.ok(open(u), u);
});

test("a short reply to a question of the shopping answer stays shopping, unless it is about your own things", () => {
  assert.equal(isShopping("maakt niet uit", "asked"), true);
  assert.equal(isShopping("maakt niet uit", true), false);
  assert.equal(isShopping("zet het in mijn agenda", "asked"), false);
});
