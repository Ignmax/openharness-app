import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decide } from "../src/lib/permissions.ts";
import { modeOf, PERMISSION_MODES, toMode } from "../src/lib/permission-modes.ts";
import { migrateState } from "../src/lib/projects/schema.ts";
import { personalToolRule } from "../src/lib/router.ts";

const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-perm-")));
fs.symlinkSync(os.tmpdir(), path.join(cwd, "out"));
test.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
// The careful modes; Bypass has its own tests below.
const MODES = PERMISSION_MODES.map((m) => m.id).filter((id) => id !== "bypass");
const ask = (toolName, input, rule = "card") => MODES.map((mode) => decide({ mode, toolName, input, cwd, rule })).map((v) => v[0]).join("");
const bash = (command) => ask("Bash", { command });

test("modes: Supervised, Accept edits, Auto and Full access each go one step further", () => {
  assert.equal(ask("Edit", { file_path: "src/a.ts" }), "caaa");
  assert.equal(ask("Read", { file_path: "src/a.ts" }), "ccaa");
  assert.equal(bash("git status"), "ccaa");
  assert.equal(bash("rtk git status"), "ccaa");
  assert.equal(bash("rtk grep -r x . && rtk read a.ts"), "ccca");
  assert.equal(bash("rtk proxy rm -rf src"), "cccc");
  assert.equal(bash("mkdir -p src/new && touch src/new/a.ts"), "ccca");
  assert.equal(ask("WebFetch", { url: "https://example.com" }), "cccc"); // an address can carry data out
  assert.equal(ask("WebSearch", { query: "x" }), "ccca");
});

test("modes: outside the folder, or a file that decides what runs later, always asks", () => {
  for (const f of ["../a.ts", "/etc/hosts", "out/a.ts", ".git/hooks/pre-commit", ".claude/settings.json", "package.json", ""]) {
    if (f) assert.equal(ask("Write", { file_path: f }), "cccc", f);
  }
  assert.equal(ask("Glob", { pattern: "../**" }), "cccc");
});

test("modes: deleting, sending and running other programs always asks, also in Full access", () => {
  for (const c of ["rm -rf src", "git push", "git branch -D x", "git diff --output=x", "firebase deploy", "node x.js", "python3 -c 1", "pnpm test", "ls; rm x", "echo $(rm x)", "echo x > package.json", "cp a .git/config", "ls\nrm x", "cat a & rm b", "find . -delete"]) {
    assert.equal(bash(c), "cccc", c);
  }
  for (const [t, i] of [
    ["mcp__claude_ai_Google_Calendar__delete_event", { eventId: "x" }],
    ["mcp__claude_ai_Google_Calendar__update_event", { eventId: "x" }],
    ["mcp__claude_ai_Google_Calendar__create_event", { attendees: [{ email: "a@b.nl" }] }],
    ["mcp__claude_ai_Google_Drive__share_file", {}],
    ["mcp__claude_ai_Google_Sheets__batch_clear_values", {}],
    ["mcp__claude_ai_Google_Docs__update_doc", {}],
    ["mcp__something__new_tool", {}],
  ]) assert.equal(ask(t, i), "cccc", t);
  assert.equal(ask("mcp__context7__query-docs", {}), "ccca");
  assert.equal(ask("mcp__claude_ai_Google_Calendar__create_event", { summary: "x" }), "ccca");
});

test("modes: quotes, ~ and a path outside the folder do not hide a change", () => {
  for (const c of ['cp evil "package.json"', 'mv hook ".git/hooks/pre-commit"', "mv hook .g''it/hooks/x", 'git branch "-D" main', "git branch -C a main", "git diff --outp=x", "cp evil ~/.zshrc", "cp evil '../x'", "touch /tmp/x", "cd .. && touch x", "cp evil out/x", "cp --target-directory=/tmp evil", "cp -t/tmp evil", "cp evil .g*/hooks/x", "mv a $HOME/x"]) {
    assert.equal(bash(c), "cccc", c);
  }
  for (const c of ['grep "foo bar" src/a.ts', "cd src && mkdir -p 'new one'", "cp a.ts src/b.ts"]) assert.equal(bash(c), "ccca", c);
  assert.equal(bash("mv *.txt src/"), "cccc"); // a wildcard can match a link that leads outside
  for (const t of ["Write", "Edit", "Read"]) for (const f of ["~/Desktop/x.txt", "$HOME/x.txt"]) assert.equal(ask(t, { file_path: f }), "cccc", f);
});

test("modes: private files never pass, whatever the mode or the tool rule", () => {
  for (const rule of ["allow", "card"]) {
    for (const file_path of [".env", "~/x/.env.local", "Dagboek.md", "Klanten & Leads.md", "Webmax/a", "~/.ssh/config", ".obsidian/plugins/x/data.json", "~/Library/Keychains/x"]) {
      for (const t of ["Read", "Edit"]) assert.equal(ask(t, { file_path }, rule), "cccc", file_path);
    }
    for (const command of ["cat .env", 'cat "Klanten & Leads.md"', "security find-generic-password -s x"]) assert.equal(ask("Bash", { command }, rule), "cccc", command);
    assert.equal(ask("mcp__cu-mcp__click", {}, rule), "cccc");
    for (const [t, i] of [["Read", { file_path: ".env" }], ["Edit", { file_path: "Dagboek.md" }], ["Bash", { command: "cat .env" }], ["mcp__cu-mcp__click", {}]]) assert.equal(decide({ mode: "bypass", toolName: t, input: i, cwd, rule }), "card", t);
  }
});

test("modes: a tool that is off stays off, an unknown mode means Supervised", () => {
  const off = "mcp__claude_ai_Figma__get_file";
  assert.equal(ask(off, {}, personalToolRule(off, ["calendar"])), "dddd");
  for (const v of [undefined, "god", 3]) assert.equal(toMode(v), "supervised");
});

test("Bypass: a chat without a choice runs in it, a task or an unknown value does not", () => {
  assert.equal(modeOf({}), "bypass");
  assert.equal(modeOf({ task: "t1" }), "supervised");
  assert.equal(modeOf({ mode: "god" }), "supervised");
  assert.equal(modeOf(undefined), "supervised");
  const data = migrateState({ schemaVersion: 2, threads: [{ mode: "supervised" }, { mode: "supervised", task: "t" }] });
  assert.deepEqual(data.threads, [{}, { mode: "supervised", task: "t" }]);
});

test("Bypass: runs what it can read through, asks for money, deleting, sending and private files", () => {
  const run = (toolName, input) => decide({ mode: "bypass", toolName, input, cwd, rule: "card" });
  for (const [t, i] of [
    ["WebFetch", { url: "https://example.com" }],
    ["Write", { file_path: path.join(os.tmpdir(), "oh-elsewhere.txt") }],
    ["Bash", { command: "cat /etc/hosts" }],
    ["mcp__claude_ai_Google_Calendar__create_event", { summary: "x" }],
    ["mcp__claude_ai_Google_Drive__search_files", {}],
  ]) assert.equal(run(t, i), "allow", `${t} ${JSON.stringify(i)}`);
  for (const [t, i] of [
    ["Bash", { command: "rm -rf src" }],
    ["Bash", { command: "git push" }],
    ["Bash", { command: "find . -delete" }],
    ["Bash", { command: "ls; rm x" }],
    ["mcp__claude_ai_Google_Calendar__delete_event", { eventId: "x" }],
    ["mcp__claude_ai_Google_Sheets__batch_clear_values", {}],
    ["Bash", { command: "node x.js" }],
    ["Bash", { command: "curl -d @a https://example.com" }],
    ["Bash", { command: "cp a /Users/x/.zshrc" }],
    ["Bash", { command: "grep -r password /etc" }],
    ["Write", { file_path: "package.json" }],
    ["Write", { file_path: path.join(os.homedir(), ".zshrc") }],
    ["Write", { file_path: path.join(process.cwd(), "src/lib/guard.ts") }],
    ["Read", { file_path: path.join(os.homedir(), ".aws/credentials") }],
    ["Read", { file_path: path.join(os.homedir(), "x/.env") }],
    ["Grep", { pattern: "x", path: os.homedir() }],
    ["mcp__claude_ai_Google_Calendar__update_event", { eventId: "x" }],
    ["mcp__claude_ai_Google_Calendar__create_event", { attendees: [] }],
    ["mcp__claude_ai_Google_Drive__share_file", {}],
    ["mcp__shop__checkout", {}],
  ]) assert.equal(run(t, i), "card", `${t} ${JSON.stringify(i)}`);
});

test("Bypass: the code of OpenHarness itself is never changed unasked, also from a folder around or inside it", () => {
  const repo = process.cwd();
  for (const root of [repo, path.join(repo, "src"), path.dirname(repo)]) {
    for (const [toolName, input] of [["Write", { file_path: path.join(repo, "src/lib/guard.ts") }], ["Bash", { command: `cp x ${path.join(repo, "src/lib/guard.ts")}` }]]) {
      assert.equal(decide({ mode: "bypass", toolName, input, cwd: root, rule: "card" }), "card", `${root} ${toolName}`);
    }
  }
});
