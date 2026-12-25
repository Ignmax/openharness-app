import { test } from "node:test";
import assert from "node:assert/strict";

const { applyPersonal, homeId } = await import("../src/lib/personal.ts");
const { memoryGroups } = await import("../src/lib/memory-view.ts");
const { classifyHttpError } = await import("../src/lib/provider-client.ts");

const data = () => ({ me: {}, bots: [{ id: "b1", name: "Guide" }], projects: [], threads: [], deletedBots: [] });
const run = (d, a) => applyPersonal(d, a, { now: 1, id: `${Math.random()}`.slice(2) });

test("delete all chats: only the bot's own chat stays, empty", () => {
  const d = data();
  const said = [{ id: "u", role: "user", content: "hi" }];
  d.threads = [{ id: homeId("b1"), bots: ["b1"], home: true, messages: [...said], claudeSessionId: "s" }, { id: "t2", bots: ["b1"], messages: [...said] }];
  run(d, { action: "chat.deleteAll" });
  assert.deepEqual(d.threads.map((t) => [t.id, t.messages.length, t.claudeSessionId]), [[homeId("b1"), 0, undefined]]);
});

test("a project name is used once", () => {
  const d = data();
  run(d, { action: "project.create", name: "Site" });
  assert.throws(() => run(d, { action: "project.create", name: "site " }), /already a project/);
  const other = run(d, { action: "project.create", name: "Other" });
  assert.throws(() => run(d, { action: "project.save", id: other, name: "SITE" }), /already a project/);
  run(d, { action: "project.save", id: other, name: "Other" });
});

test("a fact saved for all bots is listed once", () => {
  const groups = memoryGroups({ core: ["x"], bots: { b1: ["x", "y"] }, late: {} }, [{ id: "b1", name: "Guide" }], {});
  assert.deepEqual(groups.map((g) => g.facts), [["x"], ["y"]]);
});

test("Google's words for a wrong key mean a wrong key", () => {
  assert.equal(classifyHttpError(400, '{"error":{"message":"Please pass a valid API key"}}', "Google").code, "auth");
});
