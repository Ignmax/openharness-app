// Keeps the Mac awake while something runs. `caffeinate -w` ends by itself when this server ends, also after a crash,
// so it can never outlive the app. It stops idle sleep only: a closed lid still puts the Mac to sleep, unless it is on
// power with an external display. Usage: `const release = keepAwake(); try { … } finally { release(); }`
import { spawn, type ChildProcess } from "node:child_process";

const g = globalThis as unknown as { __ohAwake?: { users: number; child: ChildProcess | null } };
const state = (g.__ohAwake ??= { users: 0, child: null }); // globalThis: dev hot reload must not lose the process

export function keepAwake(): () => void {
  state.users++;
  if (!state.child && process.platform === "darwin") {
    const child = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
    const forget = () => state.child === child && (state.child = null);
    child.once("error", forget).once("exit", forget);
    child.unref();
    state.child = child;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--state.users > 0) return;
    state.child?.kill();
    state.child = null;
  };
}

/** Whether the Mac is really being kept awake now. */
export const isAwake = () => state.child !== null;
