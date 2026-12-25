import test from "node:test";
import assert from "node:assert/strict";

import { parseMarkdown, parseInline, safeHref, toPlainText } from "../src/lib/markdown.ts";

/** All visible text outside code, to check that no "**" or HTML ever turns into markup. */
function proseText(nodes) {
  let s = "";
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.t === "text") s += n.v;
    if (n.c) walk(n.c);
    if (n.items) n.items.forEach((it) => walk(it.c));
    if (n.head) n.head.forEach(walk);
    if (n.rows) n.rows.forEach((r) => r.forEach(walk));
  };
  walk(nodes);
  return s;
}
const links = (nodes) => JSON.stringify(nodes).match(/"href":"[^"]*"/g) || [];

test("inline: bold, italic, code, strike", () => {
  assert.deepEqual(parseInline("**vet** en *schuin* en `code` en ~~weg~~"), [
    { t: "strong", c: [{ t: "text", v: "vet" }] },
    { t: "text", v: " en " },
    { t: "em", c: [{ t: "text", v: "schuin" }] },
    { t: "text", v: " en " },
    { t: "code", v: "code" },
    { t: "text", v: " en " },
    { t: "del", c: [{ t: "text", v: "weg" }] },
  ]);
  assert.deepEqual(parseInline("__ook vet__"), [{ t: "strong", c: [{ t: "text", v: "ook vet" }] }]);
  assert.deepEqual(parseInline("*a **b** c*"), [
    { t: "em", c: [{ t: "text", v: "a " }, { t: "strong", c: [{ t: "text", v: "b" }] }, { t: "text", v: " c" }] },
  ]);
});

test("inline: snake_case, maths and escapes stay text", () => {
  assert.deepEqual(parseInline("mijn_var_naam"), [{ t: "text", v: "mijn_var_naam" }]);
  assert.deepEqual(parseInline("2 * 3 * 4"), [{ t: "text", v: "2 * 3 * 4" }]);
  assert.deepEqual(parseInline("\\*geen\\* nadruk"), [{ t: "text", v: "*geen* nadruk" }]);
  assert.deepEqual(parseInline("`a ** b`"), [{ t: "code", v: "a ** b" }]);
});

test("never a loose ** on screen, also while streaming", () => {
  for (const s of ["**vet zonder eind", "tekst **", "a ** b", "**", "****", "** spatie", "eerst **vet** dan **half", "- **item"]) {
    const text = proseText(parseMarkdown(s));
    assert.ok(!text.includes("**"), `${JSON.stringify(s)} -> ${JSON.stringify(text)}`);
  }
  assert.deepEqual(parseInline("**vet wo"), [{ t: "strong", c: [{ t: "text", v: "vet wo" }] }]);
  assert.deepEqual(parseInline("`code die nog stre"), [{ t: "code", v: "code die nog stre" }]);
});

test("blocks: headings, lists, quote, hr, paragraphs keep line breaks", () => {
  const blocks = parseMarkdown("# Titel\n\nRegel een\nregel twee\n\n- a\n- **b**\n  vervolg\n\n1. een\n2. twee\n\n> citaat\n\n---");
  assert.deepEqual(blocks.map((b) => b.type), ["heading", "para", "list", "list", "quote", "hr"]);
  assert.equal(blocks[0].level, 1);
  assert.deepEqual(blocks[1].c, [{ t: "text", v: "Regel een" }, { t: "br" }, { t: "text", v: "regel twee" }]);
  assert.equal(blocks[2].ordered, false);
  assert.deepEqual(blocks[2].items[1].c, [{ t: "strong", c: [{ t: "text", v: "b" }] }, { t: "br" }, { t: "text", v: "vervolg" }]);
  assert.equal(blocks[3].ordered, true);
  assert.equal(blocks[3].start, 1);
  assert.equal(parseMarkdown("3. drie\n4. vier")[0].start, 3);
  assert.deepEqual(parseMarkdown("- a\n  - b")[0].items.map((i) => i.depth), [0, 1]);
});

test("code blocks: language, closed and unclosed (streaming)", () => {
  assert.deepEqual(parseMarkdown("```ts\nconst a = 1;\n```\nna"), [
    { type: "code", lang: "ts", text: "const a = 1;", open: false },
    { type: "para", c: [{ t: "text", v: "na" }] },
  ]);
  const open = parseMarkdown("Kijk:\n```js\nconsole.log('**niet vet**')\n<script>alert(1)</script>");
  assert.equal(open.length, 2);
  assert.deepEqual(open[1], {
    type: "code",
    lang: "js",
    text: "console.log('**niet vet**')\n<script>alert(1)</script>",
    open: true,
  });
  assert.equal(parseMarkdown("````\n```\nbinnen\n```\n````")[0].text, "```\nbinnen\n```");
});

test("tables", () => {
  const [t] = parseMarkdown("| Naam | Aantal |\n|---|:-:|\n| **a** | 1 |\n| b \\| c | 2 |");
  assert.equal(t.type, "table");
  assert.deepEqual(proseText(t.head), "NaamAantal");
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows[0][0], [{ t: "strong", c: [{ t: "text", v: "a" }] }]);
  assert.deepEqual(t.rows[1][0], [{ t: "text", v: "b | c" }]);
});

test("links: only http(s), with safe href", () => {
  assert.deepEqual(parseInline("[site](https://example.com/a?b=1)"), [
    { t: "link", href: "https://example.com/a?b=1", c: [{ t: "text", v: "site" }] },
  ]);
  assert.deepEqual(parseInline("zie https://example.com/x."), [
    { t: "text", v: "zie " },
    { t: "link", href: "https://example.com/x", c: [{ t: "text", v: "https://example.com/x" }] },
    { t: "text", v: "." },
  ]);
  assert.deepEqual(links(parseInline("(https://en.wikipedia.org/wiki/A_(b))")), ['"href":"https://en.wikipedia.org/wiki/A_(b)"']);
});

test("malicious input never becomes a link or markup", () => {
  const bad = [
    "[klik](javascript:alert(1))",
    "[klik](JavaScript:alert('x'))",
    "[klik]( javascript:alert(1) )",
    "[klik](data:text/html,<script>alert(1)</script>)",
    "[klik](vbscript:msgbox)",
    "[klik](//evil.example)",
    "[klik](/relatief)",
    "javascript:alert(1)",
    "<a href=\"javascript:alert(1)\">x</a>",
    "<img src=x onerror=alert(1)>",
  ];
  for (const s of bad) assert.deepEqual(links(parseMarkdown(s)), [], s);
  assert.equal(proseText(parseInline("[klik](javascript:alert(1))")), "klik");
  // HTML is just text: React escapes it.
  assert.deepEqual(parseMarkdown("<script>alert(1)</script>"), [
    { type: "para", c: [{ t: "text", v: "<script>alert(1)</script>" }] },
  ]);
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("https://ok.example/\u0000"), null);
  assert.equal(safeHref("http://ok.example"), "http://ok.example/");
});

test("big or odd input does not hang or throw", () => {
  const start = Date.now();
  parseMarkdown("*".repeat(5000) + "_".repeat(5000) + "[".repeat(2000) + "`".repeat(2000));
  parseMarkdown("**a ".repeat(2000));
  parseMarkdown("| a |\n|---|\n" + "| x |\n".repeat(2000));
  parseMarkdown("");
  assert.ok(Date.now() - start < 2000, "parser too slow");
});

test("plain text for previews has no markers", () => {
  assert.equal(toPlainText("**Antwoord:** RAM is *snel*.\n\n- een\n- `twee`"), "Antwoord: RAM is snel. een twee");
  assert.equal(toPlainText("# Kop\n```js\nx()\n```"), "Kop x()");
});
