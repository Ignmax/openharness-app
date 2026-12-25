import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { extractText } from "../src/lib/extract.ts";

const mac = { skip: process.platform !== "darwin" };
test("Word and PDF files become text", mac, async () => {
  const doc = (f) => execFileSync("/usr/bin/textutil", ["-convert", f, "-stdout", "-stdin", "-format", "txt", "-inputencoding", "UTF-8"], { input: "Hallo café" });
  assert.equal(await extractText("a.docx", doc("docx")), "Hallo café");
  assert.equal(await extractText("A.RTF", doc("rtf")), "Hallo café");
  const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 39>>stream
BT /F1 24 Tf 40 150 Td (Hello PDF) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`;
  assert.equal(await extractText("a.pdf", Buffer.from(pdf)), "Hello PDF");
});
test("a broken or unknown file gives a clear error", mac, async () => {
  await assert.rejects(extractText("a.pdf", Buffer.from("x")), /No text/);
  await assert.rejects(extractText("a.docx", Buffer.from("x")), /could not be read/);
  await assert.rejects(extractText("a.exe", Buffer.from("x")), /does not work/);
});
