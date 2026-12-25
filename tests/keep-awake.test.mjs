import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { keepAwake } from "../src/lib/keep-awake.ts";

const running = (pid) => {
  try {
    return execFileSync("/bin/ps", ["-axo", "command"], { encoding: "utf8" }).includes(`caffeinate -i -w ${pid}`);
  } catch {
    return false;
  }
};
const until = async (fn) => {
  for (let i = 0; i < 40 && !fn(); i++) await sleep(50);
  return fn();
};

test("keep awake: one caffeinate for all users, gone after the last release", { skip: process.platform !== "darwin" }, async (t) => {
  const a = keepAwake();
  const b = keepAwake();
  t.after(() => {
    a();
    b();
  });
  assert.ok(await until(() => running(process.pid)));
  a();
  a(); // twice counts once
  await sleep(100);
  assert.ok(running(process.pid));
  b();
  assert.ok(await until(() => !running(process.pid)));
});

test("keep awake: caffeinate ends when the server is killed", { skip: process.platform !== "darwin" }, async (t) => {
  const url = new URL("../src/lib/keep-awake.ts", import.meta.url).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `(await import(${JSON.stringify(url)})).keepAwake(); setInterval(() => {}, 1000)`], { stdio: "ignore" });
  t.after(() => child.kill("SIGKILL"));
  assert.ok(await until(() => running(child.pid)));
  child.kill("SIGKILL");
  assert.ok(await until(() => !running(child.pid)));
});
