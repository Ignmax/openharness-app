// Round 2, bug 1: in Full access no command runs without a card when it can reach outside the project folder.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oh-r2p-")));
const cwd = path.join(tmp, "project");
process.env.OPENHARNESS_DATA = path.join(cwd, "data"); // a project that holds OpenHarness' own data
const { decide, readsOwnData } = await import("../src/lib/permissions.ts");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

for (const f of ["project/src/a.ts", "project/sub/b.txt", "project/sub/leak", "project/src/b.txt", "project/data/openmuse-state.json", "secret/token", "plain/x", "repo/.git/HEAD", "repo/inner/x"]) {
  fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
  fs.writeFileSync(path.join(tmp, f), "MARK");
}
fs.symlinkSync(path.join(tmp, "secret"), path.join(cwd, "out"));
fs.symlinkSync(path.join(tmp, "secret/token"), path.join(cwd, "src/leak"));
fs.symlinkSync(path.join(tmp, "secret/not-there-yet"), path.join(cwd, "dangling"));

const rule = (mode, command, o = {}) => decide({ mode, toolName: "Bash", input: { command }, cwd, rule: "card", ...o });

test("Full access: a card for everything that is not proven to stay inside the folder", () => {
  const card = [
    "cat ~/.netrc", "cat ~root/x", "cat $HOME/.netrc", 'cat "$HOME/.netrc"', "cat /etc/hosts", "grep -r token ~/.config", "cat ../secret/token",
    "cat out/token", "cat src/leak", "head -c 9 out/token", "cat out/../secret/token", "cat < /etc/hosts", "cat src/a.ts > /tmp/x",
    "cat $(echo /etc/hosts)", "cat `echo /etc/hosts`", "cat src/a.ts | cat /etc/hosts", "cat *", "cat .?./secret/token", "cat o''ut/token",
    "cp src/a.ts dangling", "ls /", "ls ../..", "ls out/", "echo =ls", "tail -f src/a.ts", "cp -R sub x", "diff -r sub src", "grep -R x .",
    "grep -S -r x .", "grep -f src/leak x src/a.ts", "grep -fsrc/leak x", "grep --file=/etc/hosts x", "diff --from-file=/etc/hosts src/a.ts",
    "cd", "cd ..", "cd -", "cd out && cat token", "git diff --no-index /dev/null /etc/hosts", "git diff /dev/null /etc/hosts",
    "git -C .. log", "git --git-dir=/x log", "git config user.name", "git diff --ext-diff", "git log --output=x", "cat data/openmuse-state.json",
    "grep -r MARK .", "grep -r MARK data",
    // `mv` changes what a later word means, and a folder hides which file is opened (src/leak is a link).
    "mv src moved && cat moved/leak", "diff sub src", "diff sub/leak src/", "diff sub/leak src", "cp sub/leak src/", "cp sub/leak src", "mv sub/leak src",
  ];
  for (const c of card) assert.equal(rule("fullAccess", c), "card", c);
  // The same holds for what Auto shows without asking.
  for (const c of ["ls /", "ls ../..", "ls -l /etc"]) assert.equal(rule("auto", c), "card", c);
  assert.equal(decide({ mode: "fullAccess", toolName: "WebFetch", input: { url: "https://example.com/?d=x" }, cwd, rule: "card" }), "card");
  assert.equal(decide({ mode: "auto", toolName: "Read", input: { file_path: "data/openmuse-state.json" }, cwd, rule: "card" }), "card");
});

test("Full access: what stays inside the folder still runs", () => {
  const free = [
    "cat src/a.ts", "rtk grep -rn MARK src sub", 'grep -rn "a.*b|/api/x" src', "head -n 5 src/a.ts | wc -l", "ls -la src", "mkdir -p src/new && touch src/new/a.ts",
    "mkdir -p new && touch new/x", "mkdir d && mv src/b.txt d/", "cp sub/b.txt src/",
    "cd src && cat a.ts", "cp src/a.ts sub/c.ts", "diff src/a.ts sub/b.txt", "echo 'a $b *'", "pwd", "date +%F",
  ];
  for (const c of free) assert.equal(rule("fullAccess", c), "allow", c);
});

test("Full access: claude moved with cd, so words count from there and the folder stays the limit", () => {
  const at = path.join(cwd, "src");
  assert.equal(rule("fullAccess", "cat leak", { cwd: at, root: cwd }), "card");
  assert.equal(rule("fullAccess", "cat a.ts", { cwd: at, root: cwd }), "allow");
  assert.equal(rule("fullAccess", "cat token", { cwd: path.join(tmp, "secret"), root: cwd }), "card");
});

test("git: only in a repository that starts inside the folder and reaches nothing outside it", () => {
  const git = (command, dir) => decide({ mode: "fullAccess", toolName: "Bash", input: { command }, cwd: path.join(tmp, dir), rule: "card" });
  assert.equal(git("git log --oneline -5", "repo"), "allow");
  assert.equal(git("git diff HEAD~1 -- x", "repo"), "allow");
  assert.equal(git("git show HEAD:inner/x", "repo"), "allow");
  assert.equal(git("git log -p", "repo/inner"), "card"); // the repository is bigger than the folder
  assert.equal(git("git status", "plain"), "allow");
  for (const line of ["[diff]\n external = x", "[core]\n fsmonitor = x", "[core]\n worktree = /", "[include]\n path = /x"]) {
    fs.writeFileSync(path.join(tmp, "repo/.git/config"), line);
    assert.equal(git("git status", "repo"), "card", line);
  }
});

test("grep -r is allowed because it does not follow links", () => {
  const found = execFileSync("/usr/bin/grep", ["-r", "MARK", "src"], { cwd, encoding: "utf8" });
  assert.deepEqual(found.trim().split("\n").sort(), ["src/a.ts:MARK", "src/b.txt:MARK"]); // not src/leak
});

test("OpenHarness' own data gets a card also for the reads claude would do without asking", () => {
  const own = (toolName, input) => readsOwnData(toolName, input, cwd, cwd);
  assert.equal(own("Read", { file_path: path.join(cwd, "data/openmuse-state.json") }), true);
  assert.equal(own("Grep", { pattern: "x" }), true); // a search of the whole folder reads it too
  assert.equal(own("Grep", { pattern: "x", path: "src" }), false);
  assert.equal(own("Read", { file_path: path.join(cwd, "src/a.ts") }), false);
  assert.equal(decide({ mode: "auto", toolName: "Grep", input: { pattern: "x" }, cwd, rule: "card" }), "card");
});
