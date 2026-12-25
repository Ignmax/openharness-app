import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../src/lib/personal.ts";
import { personalArgs, personalToolRule } from "../src/lib/router.ts";
import { buildClaudeArgs } from "../src/lib/claude-stream.ts";

const fresh = () => {
  const d = { bots: structuredClone(P.DEFAULT_BOTS), projects: [], me: { ...P.DEFAULT_ME }, threads: [{ id: "main-chat", title: "Main chat", kind: "main", updatedAt: "", messages: [] }] };
  P.ensureHomes(d);
  let n = 0;
  return { d, act: (a) => P.applyPersonal(d, a, { now: 1, id: `x${n++}` }) };
};
const cal = "mcp__claude_ai_Google_Calendar__";

test("every bot has exactly one home chat, also after a rename", () => {
  const { d, act } = fresh();
  P.ensureHomes(d);
  assert.deepEqual(d.threads.map((t) => t.id), ["main-chat", "bot-moss", "bot-pip", "bot-otto"]);
  act({ action: "bot.save", id: "moss", name: "  Bolt@: ", shape: 9, connectors: ["figma", "evil"] });
  assert.equal(d.bots[0].name, "Bolt");
  assert.equal(d.bots[0].shape, 0);
  assert.deepEqual(d.bots[0].connectors, ["figma"]);
  assert.equal(d.threads[1].title, "Bolt");
  act({ action: "bot.save", id: "moss", name: "   " });
  assert.equal(d.bots[0].name, "Bolt");
});

test("deleting a bot keeps groups and projects working", () => {
  const { d, act } = fresh();
  const g = act({ action: "chat.create", bots: ["pip", "otto"], title: "Study" });
  const p = act({ action: "project.create", name: "Exam", bots: ["pip", "nobody"] });
  assert.deepEqual(d.projects[0].bots, ["pip"]);
  act({ action: "bot.delete", id: "pip" });
  assert.deepEqual(d.threads.find((t) => t.id === g).bots, ["otto"]);
  assert.deepEqual(d.projects.find((x) => x.id === p).bots, []);
  assert.ok(!d.threads.some((t) => t.id === "bot-pip"));
  act({ action: "bot.delete", id: "otto" });
  act({ action: "chat.delete", id: g }); // was a group: with one bot left it can still go
  act({ action: "bot.delete", id: "moss" });
  assert.deepEqual(d.bots, []);
});

test("project chats, files and delete", () => {
  const { d, act } = fresh();
  const p = act({ action: "project.create", name: "Exam" });
  const c = act({ action: "chat.create", bots: ["pip"], projectId: p, title: "Vraag" });
  assert.equal(d.threads.at(-1).home, undefined);
  assert.throws(() => act({ action: "chat.create", bots: ["pip"], projectId: "nope" }), /project/);
  assert.throws(() => act({ action: "chat.delete", id: "bot-pip" }), /belongs/);
  assert.throws(() => act({ action: "chat.delete", id: "main-chat" }), /chat/);
  assert.throws(() => act({ action: "project.addFile", id: p, name: "a.pdf", text: "x\0y" }), /text files/);
  assert.throws(() => act({ action: "project.addFile", id: p, name: "a", text: "x".repeat(P.MAX_FILE_CHARS + 1) }), /too long/);
  act({ action: "project.addFile", id: p, name: "a.md", text: "hallo" });
  assert.equal(d.projects[0].files[0].size, 5);
  act({ action: "project.delete", id: p });
  assert.ok(!d.threads.some((t) => t.id === c));
});

test("a fresh topic drops the session and keeps the text", () => {
  const { d, act } = fresh();
  const t = d.threads[1];
  t.messages.push({ id: "u", role: "user", content: "hoi", timestamp: "" });
  t.claudeSessionId = "abc";
  act({ action: "chat.fresh", id: t.id });
  act({ action: "chat.fresh", id: t.id });
  assert.equal(t.claudeSessionId, undefined);
  assert.equal(t.messages.length, 2);
});

test("profile takes only valid values", () => {
  const { d, act } = fresh();
  act({ action: "me.save", name: "", lang: "fr", length: "normal", photo: "javascript:alert(1)" });
  assert.deepEqual(d.me, { ...P.DEFAULT_ME, length: "normal" });
  act({ action: "me.save", photo: "data:image/webp;base64,AAAA" });
  assert.equal(d.me.photo, "data:image/webp;base64,AAAA");
});

test("memory: the example lines are not facts, add and remove are exact", () => {
  const md = "# MEMORY\n\n## Projects\n- _(None yet)_\n";
  assert.deepEqual(P.readFacts(md), []);
  const two = P.addFact(P.addFact(P.addFact(md, "Zit in  klas b"), "Zit in klas b"), "Bouwt sites");
  assert.deepEqual(P.readFacts(two), ["Zit in klas b", "Bouwt sites"]);
  assert.deepEqual(P.readFacts(P.removeFact(two, "Zit in klas b")), ["Bouwt sites"]);
  assert.equal(P.factToRemember("Onthoud dat ik op dinsdag train"), "ik op dinsdag train");
  assert.equal(P.factToRemember("remember: I like tea"), "I like tea");
  assert.equal(P.factToRemember("Onthoud je dat ik train?"), null);
  assert.equal(P.factToRemember("Ik onthoud dat niet"), null);
});

test("the bot's connectors decide the tools", () => {
  assert.equal(personalToolRule(cal + "list_events", ["calendar"]), "allow");
  assert.equal(personalToolRule(cal + "create_event", ["calendar"]), "card");
  assert.equal(personalToolRule(cal + "list_events", ["drive"]), "deny");
  assert.equal(personalToolRule("mcp__claude_ai_Canva__get-design", ["canva"]), "allow");
  assert.equal(personalToolRule("mcp__claude_ai_Canva__copy-design", ["canva"]), "card");
  assert.equal(personalToolRule("mcp__other__list_things", ["calendar", "obsidian"]), "deny");
  assert.equal(personalToolRule("Read", ["obsidian"]), "card");
  const none = personalArgs({ connectors: [], appendPrompt: "x" });
  assert.ok(none.includes("--strict-mcp-config"));
  assert.equal(none[none.indexOf("--tools") + 1], "AskUserQuestion");
  const one = personalArgs({ connectors: ["figma"], appendPrompt: "x" });
  const { permissions } = JSON.parse(one[one.indexOf("--settings") + 1]);
  assert.ok(!one.includes("--strict-mcp-config"));
  assert.ok(permissions.deny.includes("mcp__claude_ai_Google_Calendar") && permissions.deny.includes("mcp__claude_ai_Canva"));
  assert.ok(!permissions.deny.includes("mcp__claude_ai_Figma"));
});

test("projects and connectors keep a chat on Claude", () => {
  const { d } = fresh();
  assert.equal(P.mustStayOnClaude(d.threads[1], d.bots), true);
  assert.equal(P.mustStayOnClaude(d.threads[2], d.bots), false);
  assert.equal(P.mustStayOnClaude({ ...d.threads[2], projectId: "p" }, d.bots), true);
});

test("suggestions follow the job", () => {
  assert.deepEqual(P.suggestConnectors({ name: "", job: "Legt schoolstof uit en overhoort me.", connectors: [] })[0], "obsidian");
  assert.ok(!P.suggestConnectors({ name: "", job: "Houdt mijn planning bij", connectors: ["calendar"] }).includes("calendar"));
  assert.deepEqual(P.suggestConnectors({ name: "", job: "", connectors: [] }), []);
});

test("a group answer is cut per bot", () => {
  const b = P.DEFAULT_BOTS;
  assert.deepEqual(P.splitGroup("@Pip: hoi\nmeer\n@otto: dag", b).map((s) => [s.bot?.id, s.text]), [["pip", "hoi\nmeer"], ["otto", "dag"]]);
  assert.deepEqual(P.splitGroup("los", b).map((s) => [s.bot, s.text]), [[null, "los"]]);
});

test("the prompt has the job, facts and project, and autocompact becomes a flag", () => {
  const s = P.buildPersonalPrompt({ bots: [P.DEFAULT_BOTS[0]], me: { ...P.DEFAULT_ME, call: "Sam" }, facts: ["Zit in klas b"], connectors: ["calendar"], project: { name: "Exam", desc: "", instructions: "Stap voor stap" }, files: [{ name: "a.md", text: "inhoud" }] });
  for (const w of ["Moss", "Sam", "Zit in klas b", "Stap voor stap", "inhoud", "Niet gekoppeld: Obsidian"]) assert.ok(s.includes(w), w);
  const args = buildClaudeArgs({ autocompact: "300000" });
  assert.equal(args[args.indexOf("--autocompact") + 1], "300000");
  assert.ok(!buildClaudeArgs({}).includes("--autocompact"));
});

test("text stays readable (4.5:1) in every theme, for any picked colour", async () => {
  const { readFileSync } = await import("node:fs");
  const { PALETTES, contrast, paletteFor, themeVars } = await import("../src/lib/palettes.ts");
  const css = readFileSync(new URL("../src/app/personal.css", import.meta.url), "utf8").replace(/#fff\b/g, "#FFFFFF");
  const vars = (sel) => Object.fromEntries([...css.slice(css.indexOf(sel)).split("}")[0].matchAll(/--([\w-]+):(?:var\(--t-\w+,)?(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2]]));
  const light = vars(".oh2-vars{");
  const base = { light, dark: { ...light, ...vars("html[data-oh-theme=dark] .oh2-vars{") } };
  const names = { on: "on-accent", meInk: "me-ink", sendInk: "send-ink" };
  const picks = ["#000000", "#FFFFFF", "#808080", "#FF0000", "#00FF00", "#FFFF00", "#0000FF", "#0B7A75"];
  const themes = [...Object.keys(PALETTES).map((id) => [id]), ...picks.flatMap((accent) => picks.map((bg) => ["custom", { accent, light: bg, dark: bg }]))];
  for (const mode of ["light", "dark"]) {
    for (const [id, custom] of themes) {
      for (const boost of [100, 150]) {
        const v = themeVars(paletteFor(id, custom, mode), mode, boost);
        const check = (a, b, what) => assert.ok(contrast(a, b) >= 4.5, `${mode} ${id} ${JSON.stringify(custom) ?? ""} ${what}: ${contrast(a, b).toFixed(2)}`);
        for (const bg of ["frame", "sheet", "soft", "pop", "sel"]) for (const ink of ["ink", "muted"]) check(v[`--t-${ink}`], v[`--t-${bg}`], `${ink} on ${bg}`);
        for (const [ink, bg] of [["on", "accent"], ["meInk", "me"], ["sendInk", "send"], ["act", "sheet"], ["act", "pop"]]) check(v[`--t-${ink}`], v[`--t-${bg}`], `${ink} on ${bg}`);
        for (const s of ["info", "success", "warning", "danger"]) for (const step of ["", "Darker", "Darkest"]) for (const bg of ["sheet", "pop", "soft", `${s}Lightest`]) check(v[`--t-${s}${step}`], v[`--t-${bg}`], `${s}${step} on ${bg}`);
      }
    }
    // The stylesheet paints Classic before any script runs, so both must agree.
    for (const [k, hex] of Object.entries(themeVars(PALETTES.classic[mode], mode))) assert.equal(base[mode][names[k.slice(4)] ?? k.slice(4).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)], hex, `${mode} ${k}`);
  }
});

test("Obsidian: the diary, the client list and plugin keys stay closed", async () => {
  const { hardBlockReason } = await import("../src/lib/guard.ts");
  const read = (p) => hardBlockReason("Read", { file_path: `/v/Obsidian Vault/${p}` }, "/v");
  for (const p of ["Over mij/Dagboek.md", "test-dagboek-x.md", "Dagboek/maandag.md", "bedrijf/Klanten & Leads.md", ".obsidian/plugins/x/data.json", ".env.local"]) assert.ok(read(p), p);
  for (const p of ["Start.md", "Projecten/OpenHarness.md", "Klanten.md", "data.json"]) assert.equal(read(p), null, p);
});

test("loose chats: only chats outside projects, newest first, grouped by day", () => {
  const { d, act } = fresh();
  const p = act({ action: "project.create", name: "Site" });
  act({ action: "chat.create", bots: ["pip"], projectId: p });
  const a = act({ action: "chat.create", bots: ["pip"], title: "Oud" });
  const b = act({ action: "chat.create", bots: ["pip"], title: "Nieuw" });
  d.threads.find((t) => t.id === a).at = 0;
  assert.deepEqual(P.looseChats(d.threads).map((t) => t.id), [b, a]);
  const now = new Date(2026, 11, 23, 0, 30);
  const at = (day, h = 23) => new Date(2026, 11, day, h).getTime();
  assert.deepEqual([at(23, 0), at(22), at(18), at(1), undefined].map((x) => P.dayGroup(x, now)), ["Today", "Yesterday", "This week", "This month", "Older"]);
});

test("a personality is one of the list and reaches the prompt", () => {
  const { d, act } = fresh();
  act({ action: "bot.save", id: "pip", tone: "direct" });
  act({ action: "bot.save", id: "pip", tone: "toString" });
  assert.equal(d.bots[1].tone, "direct");
  assert.match(P.buildPersonalPrompt({ bots: [d.bots[1]], me: P.DEFAULT_ME, facts: [], connectors: [] }), /direct en nuchter/);
});

test("a bot look keeps a valid second colour, which takes over the bottom of the palette", async () => {
  const { cleanLook, palette, COLORS, hex } = await import("../src/components/bots/shapes.ts");
  assert.equal(cleanLook({ color: "blue", color2: "pink" }).color2, "pink");
  assert.equal(cleanLook({ color2: "#AABBCC" }).color2, "#aabbcc");
  for (const color2 of [undefined, "", "nope", "#abc", 3]) assert.ok(!("color2" in cleanLook({ color: "blue", color2 })));
  assert.deepEqual(palette("blue", "blue"), palette("blue"));
  assert.deepEqual(palette("#AABBCC", "#aabbcc"), palette("#AABBCC"));
  assert.deepEqual(palette("blue", "nope"), palette("blue"));
  const two = palette("blue", "pink");
  assert.equal(two[2], COLORS.pink[2]);
  assert.equal(two[4], COLORS.pink[4]);
  assert.equal(two[3], COLORS.blue[3]);
  const lum = (h) => hex(h).map((v) => ((v /= 255), v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const light = palette("#ffffff", "yellow");
  assert.ok(lum(light[0]) <= 0.42 && lum(light[1]) <= 0.42);
  assert.equal(COLORS.blue[0], "#86a4ff"); // the presets are not changed in place
});

test("ready-made bots have a look that survives cleaning, and short rules", async () => {
  const { cleanLook } = await import("../src/components/bots/shapes.ts");
  const { PRESETS } = await import("../src/lib/bot-presets.ts");
  for (const p of PRESETS) {
    assert.deepEqual(cleanLook(p.look), p.look, p.name);
    assert.ok(p.rules && p.rules.length <= 160, p.name);
  }
});

const data = () => ({
  bots: structuredClone(P.DEFAULT_BOTS),
  me: structuredClone(P.DEFAULT_ME),
  projects: [],
  threads: [],
});
const apply = (d, a, id = "x1") => P.applyPersonal(d, a, { now: 1, id });

test("bot rules are saved trimmed and capped, and reach the prompt of one bot and of a group", () => {
  const d = data();
  apply(d, { action: "bot.save", id: "moss", rules: `  ${"r".repeat(700)}  ` });
  assert.equal(d.bots[0].rules.length, 600);
  apply(d, { action: "bot.save", id: "moss", rules: "Eerst vragen.\nNooit wissen." });
  const prompt = (bots) => P.buildPersonalPrompt({ bots, me: d.me, facts: [], connectors: [] });
  assert.match(prompt([d.bots[0]]), /Regels: Eerst vragen\. Nooit wissen\./);
  assert.match(prompt(d.bots), /- Moss: .*Regels: Eerst vragen\. Nooit wissen\./);
  apply(d, { action: "bot.save", id: "moss", rules: "   " });
  assert.doesNotMatch(prompt(d.bots), /Regels:/);
});

test("a chat leaves a project with null, a private chat never enters one; archiving unpins", () => {
  const d = data();
  const project = apply(d, { action: "project.create", name: "A" }, "1");
  const chat = apply(d, { action: "chat.create", bots: ["moss"], projectId: project }, "2");
  apply(d, { action: "chat.save", id: chat, projectId: null });
  assert.ok(!("projectId" in d.threads.find((t) => t.id === chat)));
  apply(d, { action: "chat.save", id: chat, projectId: project });
  apply(d, { action: "chat.save", id: chat, projectId: "" });
  assert.ok(!("projectId" in d.threads.find((t) => t.id === chat)));
  const secret = apply(d, { action: "chat.create", bots: ["moss"], incognito: true }, "3");
  assert.throws(() => apply(d, { action: "chat.save", id: secret, projectId: project }), P.ActionError);
  apply(d, { action: "project.save", id: project, archived: true, pinned: true, useAccountMemory: false });
  assert.equal(d.projects[0].pinned, false);
  assert.equal(d.projects[0].useAccountMemory, false);
});

test("the bot of a next chat comes from the project it starts in, not from the page that is open", () => {
  const bots = P.DEFAULT_BOTS;
  assert.equal(P.startBot(bots, { bots: ["otto"] }).id, "otto"); // an idea of a project, started from Ideas
  assert.equal(P.startBot(bots).id, "moss"); // a loose or private chat after a project chat
  assert.equal(P.startBot(bots, { bots: ["otto"] }, "pip").id, "pip"); // picked on this page
  assert.equal(P.startBot(bots, { bots: ["gone"] }, "gone").id, "moss");
});
