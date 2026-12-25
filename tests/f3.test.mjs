import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cleanCanvas, fit, toggleLink, visible, zoomAt } from "../src/lib/canvas.ts";
import { commentsText, previewAddress } from "../src/lib/preview.ts";
import { backlinks, listNotes, mapWikilinks, notePath, readNote } from "../src/lib/vault-notes.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-f3-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const vault = path.join(tmp, "Vault");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
  fs.writeFileSync(path.join(vault, rel), text);
};
put("Start.md", "---\nx: 1\n---\nSee [[Plan]], [[sub/Deep|the deep one]], [[Plan#Step 2]], [[Dagboek]] and `[[Plan]]`.");
put("Plan.md", "Back to [[start]].");
put("sub/Deep.md", "[[Dagboek]] [[out]]");
put("Dagboek.md", "[[Plan]]");
put("Mijn dagboek/x.md", "[[Plan]]");
put("Klanten & Leads.md", "[[Plan]]");
put(".obsidian/plugins/p/a.md", "[[Plan]]");
put(".env.md", "[[Plan]]");
fs.writeFileSync(path.join(tmp, "out.md"), "[[Plan]]");
fs.symlinkSync(path.join(tmp, "out.md"), path.join(vault, "out.md"));
fs.symlinkSync(tmp, path.join(vault, "way-out"));
fs.symlinkSync(path.join(vault, "Dagboek.md"), path.join(vault, "innocent.md"));

test("private notes and symlinks never show up, and cannot be asked for", async () => {
  const { status, notes } = await listNotes(vault);
  assert.equal(status, "ok");
  assert.deepEqual(notes.map((n) => n.id).sort(), ["Plan.md", "Start.md", "sub/Deep.md"]);
  for (const id of ["Dagboek.md", "dagboek.md", "Mijn dagboek/x.md", "Klanten & Leads.md", ".obsidian/plugins/p/a.md", ".env.md", "out.md", "way-out/out.md", "innocent.md", "../out.md", path.join(tmp, "out.md"), "none.md"]) {
    assert.equal(await notePath(vault, id), null, id);
    assert.equal(await readNote(vault, id), null, id);
    assert.equal(await backlinks(vault, id), null, id);
  }
  assert.equal((await listNotes(path.join(tmp, "nothing"))).status, "missing");
});

test("wikilinks: alias, heading, table, code stays, private looks unknown", async () => {
  const got = [];
  mapWikilinks("[[a|b]] [[a#h]] [[a\\|c]] ![[d]] [[#h]] `[[no]]`\n```\n[[no]]\n```", (t, l) => (got.push([t, l]), ""));
  assert.deepEqual(got, [["a", "b"], ["a", "a#h"], ["a", "c"], ["d", "d"], ["", "h"]]);
  const note = await readNote(vault, "Start.md");
  assert.equal(note.markdown, "See [Plan](https://note.invalid/Plan.md), [the deep one](https://note.invalid/sub%2FDeep.md), [Plan#Step 2](https://note.invalid/Plan.md), Dagboek and `[[Plan]]`.");
  assert.equal(note.obsidian, "obsidian://open?vault=Vault&file=Start");
});

test("backlinks come only from notes that may be seen", async () => {
  assert.deepEqual((await backlinks(vault, "Plan.md")).map((n) => n.id), ["Start.md"]);
  assert.deepEqual((await backlinks(vault, "sub/Deep.md")).map((n) => n.id), ["Start.md"]);
});

test("the preview only takes a local dev server, never the app itself", () => {
  const app = { hostname: "127.0.0.1", port: "3000" };
  assert.deepEqual(previewAddress("localhost:5173/a", app), { url: "http://localhost:5173/a", src: "http://localhost:5173/a" });
  assert.deepEqual(previewAddress("http://[::1]:8080", app).src, "http://[::1]:8080/");
  // same host name as the app would get the app's cookie
  assert.equal(previewAddress("127.0.0.1:5173", app).src, "http://localhost:5173/");
  assert.equal(previewAddress("localhost:5173", { hostname: "localhost", port: "3000" }).src, "http://127.0.0.1:5173/");
  for (const bad of ["127.0.0.1:3000", "localhost:3000", "[::1]:3000", "https://localhost:5173", "http://example.com", "http://localhost.evil.com:5173", "http://127.0.0.1@evil.com", "http://user@localhost:5173", "javascript:alert(1)", "file:///etc/hosts", "http://192.168.1.4:5173", ""]) {
    assert.equal(previewAddress(bad, app), null, bad);
  }
  assert.equal(
    commentsText("http://localhost:5173/", 800, 600, [{ n: 2, points: [[10, 20], [30, 40]], text: " bigger " }]),
    "Comments on the preview of http://localhost:5173/ (viewport 800 x 600 px)\n2. at 20% from the left, 30% from the top, area 20% x 20%: bigger",
  );
});

test("canvas: zoom keeps the point under the pointer, fit shows all, saved data is checked", () => {
  const v = { x: 30, y: -10, z: 1 };
  const at = (w) => [(200 - w.x) / w.z, (100 - w.y) / w.z];
  for (const f of [2, 0.5, 100, 0.0001]) assert.deepEqual(at(zoomAt(v, f, 200, 100)).map(Math.round), at(v).map(Math.round));
  assert.equal(zoomAt(v, 100, 0, 0).z, 2.5);
  assert.deepEqual(fit([], 800, 600), { x: 400, y: 300, z: 1 });
  assert.deepEqual(fit([[0, 0]], 800, 600), { x: 290, y: 256, z: 1 });
  const points = [[0, 0], [4000, 3000]];
  const all = fit(points, 800, 600);
  assert.ok(points.every((p) => visible(p, all, 800, 600, 0)));
  assert.equal(visible([4000, 3000], { x: 0, y: 0, z: 1 }, 800, 600), false);
  assert.deepEqual(toggleLink([["t:a", "t:b"]], "t:b", "t:a"), []);
  assert.deepEqual(toggleLink([], "t:a", "t:a"), []);
  assert.deepEqual(cleanCanvas({ pos: { "t:a": [1.4, 2], "t:b": [null, 1], bad: [1, 1] }, links: [["t:a", "i:b"], ["i:b", "t:a"], ["t:a", "t:a"], ["x", "t:a"]] }), { pos: { "t:a": [1, 2] }, links: [["t:a", "i:b"]] });
});
