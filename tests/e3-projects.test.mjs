// E3: idea links to gone projects, the file preview GET, and unlinking a chat from its project.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const src = new URL("../src/", import.meta.url).pathname;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "next/server") return next("next/server.js", ctx);
    const base = spec.startsWith("@/") ? src + spec.slice(2) : spec.startsWith(".") && ctx.parentURL?.includes("/src/") ? new URL(spec, ctx.parentURL).pathname : null;
    const file = base && [base, `${base}.ts`, `${base}/index.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    return next(file ? pathToFileURL(file).href : spec, ctx);
  },
});

const data = fs.mkdtempSync(path.join(os.tmpdir(), "oh-e3-"));
process.env.OPENHARNESS_DATA = data;
test.after(() => fs.rmSync(data, { recursive: true, force: true }));

const { applyIdea, IdeaError } = await import("../src/lib/projects/ideas.ts");
const { ideaTarget, looseChats } = await import("../src/lib/personal.ts");
const { chatTime } = await import("../src/lib/projects/ideas-time.ts");
const { loadState } = await import("../src/lib/store.ts");
const { POST, GET } = await import("../src/app/api/personal/route.ts");

const post = async (a) => {
  const r = await POST(new Request("http://127.0.0.1/api/personal", { method: "POST", body: JSON.stringify(a) }));
  return { status: r.status, ...(await r.json()) };
};
const get = async (project, file) => {
  const r = await GET(new Request(`http://127.0.0.1/api/personal?project=${encodeURIComponent(project)}&file=${encodeURIComponent(file)}`));
  return { status: r.status, ...(await r.json()) };
};

test("an idea of a deleted project stays usable and loses the dead link on save", () => {
  const make = () => ({ projects: [{ id: "p1" }], ideas: [{ id: "i1", title: "a", description: "", projectId: "gone" }] });
  assert.equal(ideaTarget({ projectId: "gone" }, [{ id: "p1" }], false), undefined);
  for (const a of [{ action: "update", id: "i1", title: "b", projectId: "gone" }, { action: "update", id: "i1", title: "b" }]) {
    const s = make();
    applyIdea(s, a, "x");
    assert.equal(s.ideas[0].title, "b");
    assert.ok(!("projectId" in s.ideas[0]));
  }
  const s = make();
  applyIdea(s, { action: "update", id: "i1", projectId: "p1" }, "x");
  assert.equal(s.ideas[0].projectId, "p1");
  assert.throws(() => applyIdea(make(), { action: "update", id: "i1", projectId: "other" }, "x"), IdeaError);
});

test("preview reads only files that are in the state, and says when one is lost", async () => {
  const { id: p } = await post({ action: "project.create", name: "P" });
  const { id: f } = await post({ action: "project.addFile", id: p, name: "n.txt", text: "<b>hi</b>" });
  assert.equal((await get(p, f)).text, "<b>hi</b>");
  assert.equal((await get("../..", f)).status, 404);
  assert.equal((await get(p, "../../openmuse-state")).status, 404);
  const dir = path.join(data, "projects", p);
  fs.renameSync(path.join(dir, `${f}.txt`), path.join(dir, "moved"));
  const lost = await get(p, f);
  assert.equal(lost.status, 404);
  assert.match(lost.error, /missing/);
});

test("memory switch is stored; removing a chat from its project makes it a loose chat", async () => {
  const made = await post({ action: "project.create", name: "Q" });
  const p = made.id;
  const off = await post({ action: "project.save", id: p, useAccountMemory: false });
  const saved = off.state.projects.find((x) => x.id === p);
  assert.equal(saved.useAccountMemory, false);
  assert.equal(saved.name, "Q");
  assert.equal(loadState().projects.find((x) => x.id === p).useAccountMemory, false); // still so after a reload
  const chat = await post({ action: "chat.create", bots: [off.state.bots[0].id], projectId: p });
  assert.equal(chat.status, 200);
  const after = await post({ action: "chat.save", id: chat.id, projectId: null });
  assert.equal(after.status, 200);
  const t = after.state.threads.find((x) => x.id === chat.id);
  assert.ok(!t.projectId);
  assert.ok(looseChats(after.state.threads).some((x) => x.id === chat.id));
});

test("deleting a project keeps its ideas, without the link", async () => {
  const { id: p } = await post({ action: "project.create", name: "R" });
  const { updateState } = await import("../src/lib/store.ts");
  updateState((st) => applyIdea(st, { action: "create", title: "keep me", projectId: p }, "r"));
  const r = await post({ action: "project.delete", id: p });
  const idea = r.state.ideas.find((i) => i.title === "keep me");
  assert.ok(idea && !("projectId" in idea));
  assert.ok(!("projectId" in loadState().ideas.find((i) => i.title === "keep me")));
});

test("chat times: today, yesterday, older, another year, missing or broken", () => {
  const now = new Date(2026, 11, 24, 12, 0);
  assert.equal(chatTime(new Date(2026, 11, 24, 0, 5).getTime(), now), "00:05");
  assert.equal(chatTime(new Date(2026, 11, 23, 23, 59).getTime(), now), "Yesterday");
  assert.equal(chatTime(new Date(2026, 11, 3).getTime(), now), "3 Dec");
  assert.equal(chatTime(new Date(2025, 11, 3).getTime(), now), "3 Dec 2025");
  for (const bad of [undefined, 0, NaN, 1e20]) assert.equal(chatTime(bad, now), "");
});

test("the language, country and currency are still there after a restart", async () => {
  const saved = { language: "de", shopCountry: "BE", shopCurrency: "EUR" };
  fs.writeFileSync(path.join(data, "openmuse-state.json"), JSON.stringify({ settings: saved }));
  const { loadState } = await import("../src/lib/store.ts");
  const { language, shopCountry, shopCurrency } = loadState().settings;
  assert.deepEqual({ language, shopCountry, shopCurrency }, saved);
  assert.equal((await import("../src/lib/i18n.ts")).lang(), "de");
});
