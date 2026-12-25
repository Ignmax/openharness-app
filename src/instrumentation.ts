// Runs once when the server starts. Everything sits inside the runtime check, so the edge build never sees node:child_process.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // The Mac app holds the other end of stdin. It closes when the app is gone, also after a crash or force quit: stop too,
    // through SIGTERM, so the claude processes are stopped the same way as on a normal quit.
    if (process.env.OPENHARNESS_APP === "1") {
      const stop = () => process.kill(process.pid, "SIGTERM");
      process.stdin.on("end", stop).on("error", stop).resume();
    }
    // Not awaited: Next holds the first page until register() is done, and this starts the claude program.
    void import("@/lib/claude")
      .then(({ getAuthStatus }) => getAuthStatus(true))
      .then((s) => {
        if (!s.loggedIn) console.warn("[openharness] Claude is not logged in. In Terminal type: claude, then /login.");
        else if (s.authMethod !== "claude.ai") console.warn(`[openharness] Claude uses '${s.authMethod}' instead of your claude.ai login.`);
        else console.log("[openharness] Claude login OK (claude.ai).");
      })
      .catch((err) => console.warn("[openharness] Could not check the Claude login:", err));
    void Promise.all([import("@/lib/store"), import("@/lib/personal")])
      .then(([{ updateState }, { sweepPrivate }]) => updateState(sweepPrivate))
      .catch((err) => console.warn("[openharness] Could not remove private chats:", err));
    void import("@/lib/awake")
      .then(({ syncAwake }) => syncAwake())
      .catch((err) => console.warn("[openharness] Could not keep the Mac awake:", err));
    // Daily and weekly tasks that the owner switched on; without this they wait until the Tasks screen is opened.
    void import("@/lib/run-once")
      .then(({ startTaskRunner }) => startTaskRunner())
      .catch((err) => console.warn("[openharness] Could not start the tasks:", err));
  }
}
