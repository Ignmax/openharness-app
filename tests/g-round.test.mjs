// Chat bar, eyes and Memory. Runs on a temporary data folder and a fake HOME, never on data/.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { test } from "node:test";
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
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-g-")));
process.env.HOME = home;
process.env.OPENHARNESS_DATA = path.join(home, "data");
delete process.env.OPENMUSE_WORKSPACE_DIR;
fs.mkdirSync(process.env.OPENHARNESS_DATA, { recursive: true });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const { autoNext } = await import("@/lib/auto-route");
const { firstModels } = await import("@/components/personal/picker");
const { cleanLook, EYES, EYE_NAMES } = await import("@/components/bots/shapes");
const { withColors } = await import("@/components/bots/own-colors");
const { memoryCount, memoryGroups } = await import("@/lib/memory-view");
const { loadState, updateState, changeMemory } = await import("@/lib/store");
const { addBotFact, memoryList } = await import("@/lib/memory");
const { addFact, pickOf, removeFact } = await import("@/lib/personal");
const plan = await import("@/lib/run-plan");
const workspace = await import("@/app/api/workspace/route");
const settings = await import("@/app/api/settings/route");
const post = async (route, body) => {
  const r = await route.POST(new Request("http://127.0.0.1/api", { method: "POST", body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};
const thread = (more = {}) => ({ id: "t1", title: "x", kind: "side", updatedAt: "", messages: [], bots: [loadState().bots[0].id], connectors: [], ...more });

test("the chat bar names the model the engine really takes, also when the plan is almost used up", async () => {
  const full = { fiveHour: { utilization: 0.95, resetsAt: null }, sevenDay: null };
  for (const limits of [null, full]) {
    updateState((s) => void (s.limits = limits ?? undefined));
    for (const text of ["hoe laat is het", "brainstorm namen voor mijn site", "gebruik opus hiervoor", "schrijf een verslag over de economie"]) {
      const real = await plan.planRun(thread(), text);
      const shown = autoNext({ text, connectors: [], limits }, Date.now());
      assert.deepEqual([shown.model, shown.effort], [real.model, real.effort], text);
    }
  }
  updateState((s) => void (s.limits = undefined));
});

test("the first layer of the picker: Auto and three models, no doubles, and what is on now", () => {
  assert.deepEqual(firstModels(["claude-opus-5-6"], "auto"), ["auto", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"]);
  assert.equal(firstModels([], "api:x/y").at(-1), "api:x/y");
});

test("eight kinds of eyes, all kept when a look is saved", () => {
  assert.equal(Object.keys(EYE_NAMES).length, 8);
  for (const eyes of Object.keys(EYE_NAMES)) {
    assert.equal(cleanLook({ style: "glass", shape: "cloud", color: "blue", eyes }).eyes, eyes);
    assert.equal(EYES[eyes].length, 2);
  }
  assert.equal(cleanLook({ eyes: "constructor" }).eyes, "long");
});

test("own colours: newest first, six at most, only real colours", () => {
  assert.deepEqual(withColors(["#111111", "#222222"], ["#222222", undefined, "blue"]), ["#222222", "#111111"]);
  assert.equal(withColors(["#000001", "#000002", "#000003", "#000004", "#000005", "#000006"], ["#000007"]).length, 6);
  assert.deepEqual(withColors("broken", []), []);
});

test("Memory: search, filter per bot and a fact on its way out", () => {
  const s = { core: ["Zit in klas B", "Houdt van thee"], bots: { a: ["Toets Engels dinsdag"], b: ["Zit in klas B"] }, late: {} };
  const bots = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  assert.equal(memoryCount(s), 3);
  assert.deepEqual(memoryGroups(s, bots, { find: "engels TOETS" }).map((g) => g.id), ["a"]);
  assert.deepEqual(memoryGroups(s, bots, { only: ["a"] }).map((g) => g.id), ["", "a"]);
  assert.deepEqual(memoryGroups(s, bots, { gone: ["Zit in klas B"] }).map((g) => g.facts), [["Houdt van thee"], ["Toets Engels dinsdag"]]);
});

test("Memory paused: nothing is read and nothing is saved, and the answer says so", async () => {
  const id = loadState().bots[0].id;
  changeMemory((m) => addFact(m, "Zebrafeit een"));
  addBotFact(id, "Zebrafeit twee");
  const seen = async () => JSON.stringify((await plan.planRun(thread(), "wat weet je over zebrafeit")).context);
  assert.match(await seen(), /Zebrafeit een/);
  await post(settings, { settings: { memoryPaused: true } });
  assert.equal(loadState().settings.memoryPaused, true); // also after loading from disk
  assert.doesNotMatch(await seen(), /Zebrafeit/);
  const run = await plan.planRun(thread(), "onthoud dat ik thee drink");
  assert.match(run.note, /memory is paused/);
  assert.equal(JSON.stringify(memoryList()).includes("thee"), false);
  await post(settings, { settings: { memoryPaused: "no" } });
  assert.equal(loadState().settings.memoryPaused, true); // only a real switch counts
  await post(settings, { settings: { memoryPaused: false } });
  assert.match(await seen(), /Zebrafeit een/);
});

test("a forgotten fact is gone everywhere, also with extra spaces or written twice", () => {
  const text = "# CORE\n- Zit in klas B\n-   Zit in klas B  \n- Zit in klas B en leert\ngewone tekst";
  assert.equal(removeFact(text, "Zit in klas B"), "# CORE\n- Zit in klas B en leert\ngewone tekst");
});

test("several facts leave in one request, and writing one again afterwards keeps it", async () => {
  const id = loadState().bots[0].id;
  changeMemory((m) => ["Rij een", "Rij twee", "Rij drie"].reduce(addFact, m));
  addBotFact(id, "Rij twee");
  const { stored } = await post(workspace, { action: "memory.remove", facts: ["Rij een", "Rij twee"] });
  const left = [...stored.core, ...Object.values(stored.bots).flat()].filter((f) => f.startsWith("Rij"));
  assert.deepEqual(left, ["Rij drie"]);
  const edited = await post(workspace, { action: "memory.edit", fact: "Rij drie", next: "Rij een" });
  assert.deepEqual(edited.stored.core.filter((f) => f.startsWith("Rij")), ["Rij een"]);
  const one = await post(workspace, { action: "memory.remove", fact: "Rij een" }); // the old form still works
  assert.equal(one.stored.core.includes("Rij een"), false);
});

test("facts of a deleted bot are shown, because Forget everything counts them", () => {
  const s = { core: ["A"], bots: { a: ["B"], old: ["C", "C"] }, late: {} };
  const shown = memoryGroups(s, [{ id: "a", name: "A" }], {});
  assert.equal(new Set(shown.flatMap((g) => g.facts)).size, memoryCount(s));
  assert.deepEqual(shown.at(-1), { id: "?", name: "Deleted bots", facts: ["C"] });
  assert.equal(memoryGroups(s, [{ id: "a", name: "A" }], { only: ["a"] }).some((g) => g.id === "?"), false);
});

test("what answers: the pick of the chat, else of its one bot, else Auto", () => {
  const bots = [{ id: "a", pick: { model: "free:x", effort: "auto" } }, { id: "b" }];
  assert.equal(pickOf({ bots: ["a"] }, bots).model, "free:x");
  assert.equal(pickOf({ bots: ["a"], pick: { model: "auto", effort: "auto" } }, bots).model, "auto");
  assert.equal(pickOf({ bots: ["a", "b"] }, bots).model, "auto");
  assert.equal(pickOf(undefined, bots).model, "auto");
});

test("Forget everything only when de gebruiker saw everything", async () => {
  const before = memoryList();
  assert.equal((await post(workspace, { action: "memory.clear", count: memoryCount(before) + 1 })).status, 409);
  assert.equal((await post(workspace, { action: "memory.clear" })).status, 409);
  assert.deepEqual(memoryList(), before);
  const { stored, status } = await post(workspace, { action: "memory.clear", count: memoryCount(before) });
  assert.equal(status, 200);
  assert.equal(memoryCount(stored), 0);
});
