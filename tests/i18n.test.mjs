import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { LANGS, lang, setLang, tr, trn } from "../src/lib/i18n.ts";
import de from "../src/lib/i18n/de.ts";
import es from "../src/lib/i18n/es.ts";
import fr from "../src/lib/i18n/fr.ts";
import nl from "../src/lib/i18n/nl.ts";

// Every text the code shows, read from the code itself: tr("…"), trn(n, "…", "…") and mark("…").
export function keysInCode(dir = path.join(import.meta.dirname, "../src")) {
  const keys = new Map();
  const wrong = [];
  for (const file of fs.readdirSync(dir, { recursive: true })) {
    if (!/\.tsx?$/.test(file) || file.startsWith("lib/i18n")) continue;
    const sf = ts.createSourceFile(file, fs.readFileSync(path.join(dir, file), "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const text = (n) => {
      if (ts.isStringLiteralLike(n)) keys.set(n.text, file);
      else if (ts.isConditionalExpression(n)) [n.whenTrue, n.whenFalse].forEach(text);
      else if (ts.isTemplateExpression(n) || ts.isBinaryExpression(n)) wrong.push(`${file}: ${n.getText()}`); // glued together: never found in a list
    };
    const walk = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        if (["tr", "mark"].includes(n.expression.text) && n.arguments[0]) text(n.arguments[0]);
        if (n.expression.text === "trn") n.arguments.slice(1, 3).forEach(text);
      }
      ts.forEachChild(n, walk);
    };
    walk(sf);
  }
  return { keys, wrong };
}
const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
const { keys, wrong } = keysInCode();

test("no text is glued together inside tr()", () => assert.deepEqual(wrong, []));
for (const [name, dict] of Object.entries({ nl, de, fr, es })) {
  test(`${name}: every text of the app is translated, with the same {holes}, and nothing is left over`, () => {
    assert.deepEqual([...keys].filter(([k]) => !dict[k]?.trim()).map(([k, file]) => `${file}: ${k}`), [], "missing");
    assert.deepEqual(Object.keys(dict).filter((k) => !keys.has(k)), [], "not used any more");
    assert.deepEqual(Object.entries(dict).filter(([k, v]) => holes(k) !== holes(v)).map(([k]) => k), [], "other {holes}");
  });
}
test("English is the fallback, and plurals follow the language", () => {
  assert.deepEqual(LANGS.map((l) => l[0]), ["en", "nl", "de", "fr", "es"]);
  setLang("xx");
  assert.equal(lang(), "en");
  assert.equal(trn(0, "{n} file", "{n} files"), "0 files");
  setLang("nl");
  assert.equal(tr("Not in any list {a}", { a: 1 }), "Not in any list 1");
  setLang("en");
});
