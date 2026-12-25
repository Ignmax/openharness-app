import test from "node:test";
import assert from "node:assert/strict";

import {
  CALENDAR_READ,
  CALENDAR_WRITE,
  CONNECTOR_MCP,
  OTHER_CONNECTORS,
  decideByRules,
  lastProject,
  matchProjects,
  needsNewRoute,
  personalToolRule,
  planningToolRule,
  profileArgs,
} from "../src/lib/router.ts";
import { PRIVATE_DENY } from "../src/lib/guard.ts";
import { modelLabel } from "../src/lib/models.ts";
import { CONNECTORS } from "../src/lib/personal.ts";
import { buildClaudeArgs } from "../src/lib/claude-stream.ts";

const P = (name, group = "persoonlijk") => ({ name, path: `/p/${group}/${name}`, group, mtimeMs: 0, agentsLocal: false });
const PROJECTS = [P("studio-nova"), P("nordika", "websites/klanten"), P("home"), P("leerapp"), P("computer-use")];
const decide = (text, last = null) => decideByRules(text, PROJECTS, last);

test("project: name in any spelling, only as whole words", () => {
  for (const t of ["maak de hero van studio nova rustiger", "studio-nova: knoppen", "Werk aan StudioNova"]) {
    assert.deepEqual(matchProjects(t, PROJECTS).strong, ["studio-nova"], t);
  }
  assert.deepEqual(matchProjects("maak de homepagina mooier", PROJECTS), { strong: [], weak: [] });
  assert.deepEqual(matchProjects("open mijn home app", PROJECTS), { strong: [], weak: ["home"] });
  assert.deepEqual(matchProjects("wat is computer use?", PROJECTS).weak, ["computer-use"]);
});

test("rules: the plan's example picks studio-nova + Sonnet", () => {
  const r = decide("maak de hero van studio nova rustiger").route;
  assert.equal(r.profile, "project");
  assert.equal(r.project, "studio-nova");
  assert.equal(r.model, "claude-sonnet-5-6");
  assert.equal(r.effort, "medium");
  assert.equal(r.by, "regels");
});

test("rules: plain question -> licht + Sonnet low, no project", () => {
  const r = decide("Wat is het verschil tussen RAM en opslag?").route;
  assert.deepEqual([r.profile, r.project, r.model, r.effort, r.by], ["licht", null, "claude-sonnet-5-6", "low", "regels"]);
});

test("rules: agenda and notes -> planning", () => {
  for (const t of ["Wat staat er morgen in mijn agenda?", "zet dit in mijn notities", "wat heb ik vrijdag"]) {
    const r = decide(t).route;
    assert.equal(r?.profile, "planning", t);
    assert.equal(r.project, null);
  }
});

test("rules: unsure cases are never guessed", () => {
  assert.deepEqual(decide("fix de footer van mijn website"), { doubt: "build question without a project name", candidates: [] });
  assert.deepEqual(decide("doe de footer van nordika zoals studio nova").candidates.sort(), ["nordika", "studio-nova"]);
  assert.deepEqual(decide("kijk even naar home").candidates, ["home"]);
});

test("rules: 'ga verder' uses the last project, but only if it still exists", () => {
  assert.equal(decide("ga verder", "nordika").route.project, "nordika");
  assert.equal(decide("ga maar door", "weg-project").route.profile, "licht");
});

test("model: Opus only when asked or for heavy project work", () => {
  assert.equal(decide("herschrijf de architectuur van studio nova").route.model, "claude-opus-5-6");
  assert.equal(decide("herschrijf de architectuur van studio nova").route.effort, "high");
  assert.equal(decide("gebruik opus: leg zwaartekracht uit").route.model, "claude-opus-5-6");
  assert.equal(decide("leg zwaartekracht uit").route.model, "claude-sonnet-5-6");
  assert.equal(decide("herschrijf dit gedicht").route.model, "claude-sonnet-5-6"); // heavy word outside a project: no Opus
});

test("thread: route once, again only when another project is named", () => {
  const cur = { profile: "project", project: "studio-nova", model: "claude-sonnet-5-6", effort: "medium", by: "regels", reason: "" };
  assert.equal(needsNewRoute(undefined, "hoi", PROJECTS), true);
  assert.equal(needsNewRoute(cur, "en maak de knoppen groter", PROJECTS), false);
  assert.equal(needsNewRoute(cur, "ok, nu studio nova footer", PROJECTS), false);
  assert.equal(needsNewRoute(cur, "en nu nordika", PROJECTS), true);
  assert.equal(needsNewRoute(cur, "wat staat er morgen in mijn agenda", PROJECTS), false);
  assert.equal(needsNewRoute({ ...cur, project: "verwijderd" }, "verder", PROJECTS), true);
  assert.equal(needsNewRoute({ ...cur, profile: "licht", project: null }, "doe dit in leerapp", PROJECTS), true);
});

test("lastProject: newest routed thread wins", () => {
  const threads = [{ route: { project: "nordika", at: 5 } }, { route: { project: "studio-nova", at: 9 } }, { route: { project: null, at: 99 } }, {}];
  assert.equal(lastProject(threads), "studio-nova");
  assert.equal(lastProject([]), null);
});

test("profiles: licht is lean, planning keeps only Google Agenda, a project chat loads no settings of de gebruiker", () => {
  const licht = profileArgs("licht", { appendPrompt: "regels" });
  assert.equal(licht[licht.indexOf("--tools") + 1], "");
  assert.equal(licht[licht.indexOf("--setting-sources") + 1], "");
  assert.ok(licht.includes("--strict-mcp-config") && licht.includes("--disable-slash-commands"));
  assert.equal(licht.at(-1), "regels");

  const vault = "/Users/x/Documents/Obsidian Vault";
  const plan = profileArgs("planning", { addDirs: [vault], deny: [`Read(/${vault}/a b.md)`] });
  assert.ok(!plan.includes("--strict-mcp-config"), "strict would hide the connectors");
  assert.equal(plan[plan.indexOf("--tools") + 1], "Read,Glob");
  assert.equal(plan[plan.indexOf("--add-dir") + 1], vault);
  const deny = JSON.parse(plan[plan.indexOf("--settings") + 1]).permissions.deny;
  assert.ok(OTHER_CONNECTORS.every((c) => deny.includes(c)));
  assert.ok(!deny.some((d) => d.includes("Google_Calendar")));
  assert.ok(deny.includes(`Read(/${vault}/a b.md)`), "a path with spaces stays one rule");

  const proj = profileArgs("project", { deny: ["Read(//p/x/**)"] });
  // "user" would run an allow rule of the owner without our card.
  assert.equal(proj[proj.indexOf("--setting-sources") + 1], "");
  assert.match(proj[proj.indexOf("--tools") + 1], /Bash,Task,AskUserQuestion,WebSearch,WebFetch/);
  assert.match(proj[proj.indexOf("--mcp-config") + 1], /mcp\.context7\.com/);
  const settings = (a) => JSON.parse(a[a.indexOf("--settings") + 1]);
  for (const a of [plan, proj]) assert.ok(PRIVATE_DENY.every((d) => settings(a).permissions.deny.includes(d)));
  assert.deepEqual(settings(proj).sandbox, { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: false });
  for (const a of [licht, plan, proj]) assert.ok(!a.includes("--bare"));
});

test("engine args: profile flags go in, resume stays last", () => {
  const sid = "8942b78f-3554-49dc-9d67-a9879723f3e7";
  const a = buildClaudeArgs({ model: "opus", effort: "high", resume: sid, profileArgs: profileArgs("licht") });
  assert.equal(a[a.indexOf("--model") + 1], "opus");
  assert.ok(a.includes("--disable-slash-commands"));
  assert.equal(a.filter((x) => x === "--strict-mcp-config").length, 1);
  assert.equal(a[a.indexOf("--permission-prompts") + 1], "host"); // bouwstap 7: cards answer permission prompts
  assert.deepEqual(a.slice(-2), ["--resume", sid]);
});

test("labels: model id -> short name", () => {
  assert.equal(modelLabel("claude-sonnet-5-5"), "Sonnet 5.5");
  assert.equal(modelLabel("claude-opus-5-5[1m]"), "Opus 5.5");
  assert.equal(modelLabel("sonnet"), "Sonnet");
  assert.equal(modelLabel(""), "unknown");
});

test("planning: agenda reads are pre-allowed, writes need a card, other tools are refused", () => {
  const cal = (t) => `mcp__claude_ai_Google_Calendar__${t}`;
  assert.deepEqual(CALENDAR_READ, ["list_calendars", "list_events", "get_event", "search_events", "suggest_time"].map(cal));
  assert.deepEqual(CALENDAR_WRITE, ["create_event", "update_event", "delete_event", "respond_to_event"].map(cal));
  for (const t of CALENDAR_READ) assert.equal(planningToolRule(t), "allow", t);
  for (const t of CALENDAR_WRITE) assert.equal(planningToolRule(t), "card", t);
  for (const t of ["mcp__claude_ai_Google_Drive__search_files", "mcp__claude_ai_Google_Calendar__nieuwe_tool", "mcp__context7__query-docs", "mcp__x"]) {
    assert.equal(planningToolRule(t), "deny", t);
  }
  assert.equal(planningToolRule("Read"), "card", "built-in tools keep the normal card");

  const plan = profileArgs("planning", { deny: ["Read(//v/**)"] });
  const perms = JSON.parse(plan[plan.indexOf("--settings") + 1]).permissions;
  assert.deepEqual(perms.allow, CALENDAR_READ);
  assert.ok(!perms.allow.some((t) => CALENDAR_WRITE.includes(t)), "a write is never pre-allowed");
  for (const p of ["licht", "project"]) {
    const s = profileArgs(p, { deny: ["Read(//v/**)"] });
    assert.equal(JSON.parse(s[s.indexOf("--settings") + 1]).permissions.allow, undefined, p);
  }
});

test("personalToolRule: every connector allows reads, cards writes and denies when off", () => {
  const mcpIds = Object.keys(CONNECTOR_MCP);
  assert.deepEqual(
    CONNECTORS.map((c) => c.id).filter((id) => id !== "obsidian").sort(),
    mcpIds.slice().sort()
  );
  for (const [id, srv] of Object.entries(CONNECTOR_MCP)) {
    const p = `mcp__claude_ai_${srv}__`;
    const others = mcpIds.filter((x) => x !== id);
    assert.equal(personalToolRule(`${p}get_item`, [id]), "allow", `${id} read`);
    assert.equal(personalToolRule(`${p}create_item`, [id]), "card", `${id} write`);
    assert.equal(personalToolRule(`${p}get_item`, others), "deny", `${id} read off`);
    assert.equal(personalToolRule(`${p}create_item`, others), "deny", `${id} write off`);
  }
  for (const verb of ["whoami", "list_x", "read-x", "get_x", "search_x", "find_x", "suggest_time"]) {
    assert.equal(personalToolRule(`mcp__claude_ai_Google_Drive__${verb}`, ["drive"]), "allow", verb);
  }
  assert.equal(personalToolRule("mcp__claude_ai_Google_Drive__readonly_x", ["drive"]), "card");
  // claude's own settings can bring other servers along: none of them runs, whatever a bot says it is linked to.
  for (const t of ["t3_thread_launch", "t3_thread_read"]) assert.equal(personalToolRule(`mcp__t3-local__${t}`, ["t3", "calendar"]), "deny", t);
  assert.equal(personalToolRule("Glob", ["obsidian"]), "card");
});
