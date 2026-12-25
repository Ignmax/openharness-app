import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CATALOG, CATEGORIES, catalogIdOf, headerOf, RECOMMENDED, builtinMatches, searchCatalog, SIGN_IN_ONLY, templateOf, toolLabel } from "../src/lib/connector-catalog.ts";
import { parseServerUrl } from "../src/lib/connectors-net.ts";

const ids = (q, c) => searchCatalog(q, c).entries.map((e) => e.id);

test("every entry is complete, has an address the app accepts and its own id", () => {
  assert.equal(new Set(CATALOG.map((e) => e.id)).size, CATALOG.length);
  assert.equal(new Set(CATALOG.map((e) => new URL(e.url).href)).size, CATALOG.length);
  for (const e of CATALOG) {
    assert.equal(parseServerUrl(e.url).protocol, "https:", e.id);
    for (const k of ["name", "line", "reads", "needs", "cost"]) assert.ok(e[k]?.trim(), `${e.id}: ${k}`);
    assert.ok(e.name.length <= 40, e.id); // the server cuts longer names
    assert.equal(e.examples.filter(Boolean).length, 2, e.id);
    assert.match(e.source, /^https:\/\//, e.id);
    assert.match(e.checked, /^\d{4}-\d{2}-\d{2}$/, e.id);
    assert.ok(CATEGORIES.some(([c]) => c === e.category), e.id);
    if (e.auth === "none") assert.equal(e.getKey, undefined, e.id);
    else {
      assert.match(e.getKey ?? "", /^https:\/\//, e.id);
      assert.equal(templateOf(e).split("{key}").length, 2, e.id);
      assert.match(headerOf(e), /^[A-Za-z-]+$/, e.id);
    }
    if (e.logo) assert.ok(fs.existsSync(`public/assets/connectors/${e.logo}.svg`), `${e.id}: logo`);
  }
  assert.ok(RECOMMENDED.length <= 4 && RECOMMENDED.every((id) => CATALOG.some((e) => e.id === id)));
});

test("whoever gets the posts or searches is named", () => {
  for (const e of CATALOG) if (e.covers || e.url.includes("pipeworx")) assert.ok(e.via, e.id);
});

test("instagram and tiktok give Buffer, and say it is not the app itself", () => {
  for (const [q, name] of [["instagram", "Instagram"], ["TikTok", "TikTok"], [" insta ", "Instagram"]]) {
    const r = searchCatalog(q);
    assert.equal(r.entries[0].id, "buffer");
    assert.equal(r.note, `${name} has no own connector. Buffer, Upload-Post and Postiz can post for you.`);
    assert.ok(!CATALOG.some((e) => e.name === name));
  }
});

test("apps that only have a sign-in are never offered", () => {
  for (const name of SIGN_IN_ONLY) {
    assert.ok(!CATALOG.some((e) => e.name === name));
    assert.equal(searchCatalog(name).note, `${name} asks for a sign-in that OpenHarness cannot do yet.`);
  }
  assert.deepEqual(ids("notion", "design"), []);
});

test("search: own name first, one letter finds only that name, nonsense finds nothing, a category narrows", () => {
  assert.equal(ids("x")[0], "x");
  assert.ok(ids("x").every((id) => ["x", "buffer", "upload-post", "postiz"].includes(id)));
  assert.equal(ids("twitter").includes("x"), true);
  assert.equal(ids("github")[0], "github");
  assert.deepEqual(searchCatalog("qqqzzz"), { entries: [], note: "" });
  assert.equal(searchCatalog("").entries.length, CATALOG.length);
  assert.ok(searchCatalog("", "social").entries.every((e) => e.category === "social"));
});

test("a stored address leads back to its entry, any other address does not", () => {
  for (const e of CATALOG) assert.equal(catalogIdOf(new URL(e.url).href), e.id);
  assert.equal(catalogIdOf("https://gateway.pipeworx.io/other/mcp"), undefined);
  assert.equal(catalogIdOf(undefined), undefined);
});

test("the connectors that come with the app are found too, and tool names read as words", () => {
  assert.ok(builtinMatches("canva", "Canva", "canv"));
  assert.ok(builtinMatches("calendar", "Google Calendar", "agenda"));
  assert.ok(!builtinMatches("figma", "Figma", "tiktok"));
  assert.equal(toolLabel("yt_video_details"), "Yt video details");
  assert.equal(toolLabel("searchGitHub"), "Search git hub");
});
