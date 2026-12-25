import { NextResponse } from "next/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractText } from "@/lib/extract";
import { stopWarm } from "@/lib/claude";
import { customIds } from "@/lib/connectors";
import { loadPhone } from "@/lib/phone";
import { extractHost } from "@/lib/request-guard";
import { listRuns } from "@/lib/run-live";
import { addBotFact, memoryRemove } from "@/lib/memory";
import { ActionError, addFact, applyPersonal, isPersonal } from "@/lib/personal";
import { sanitizeErrorMessage } from "@/lib/security";
import { slimState } from "@/lib/slim";
import { changeMemory, loadState, projectFilePath, readProjectFile, readWorkspaceFiles, updateState, writeProjectFile } from "@/lib/store";
import { taskStore } from "@/lib/tasks";
import { tr } from "@/lib/i18n";

// Read-only preview of a project file. Only ids that are in the state reach the disk.
export async function GET(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const q = new URL(req.url).searchParams;
    const projectId = q.get("project");
    const fileId = q.get("file");
    if (!projectId || !fileId) return NextResponse.json({ error: tr("Missing project or file.") }, { status: 400 });
    const project = loadState().projects.find((p) => p.id === projectId);
    const file = project?.files.find((f) => f.id === fileId);
    if (!project || !file) return NextResponse.json({ error: tr("File not found.") }, { status: 404 });
    // readProjectFile answers "" for a lost file, which would look like an empty one.
    if (!fs.existsSync(projectFilePath(project.id, file.id))) return NextResponse.json({ error: tr("This file is missing. Remove it and add it again.") }, { status: 404 });
    return NextResponse.json({ name: file.name, size: file.size, text: readProjectFile(project.id, file.id) });
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
  }
}

// Every change to bots, projects, chats, profile and memory of Personal (rules in src/lib/personal.ts).
export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const a = (await req.json()) as Record<string, unknown>;
    // Which apps a bot may use is chosen on the Mac only, like the connectors themselves.
    const phone = loadPhone().host;
    if (phone && ("connectors" in a || a.action === "chat.export" || a.action === "chat.deleteAll") && extractHost(req.headers.get("host")) === phone) return NextResponse.json({ error: "Only on the Mac." }, { status: 403 });
    if (!a || typeof a !== "object" || Array.isArray(a)) throw new ActionError(tr("Invalid request body."));
    if (a.action === "memory.add" || a.action === "memory.remove") {
      const fact = typeof a.fact === "string" ? a.fact : "";
      if (a.action === "memory.remove") memoryRemove(fact);
      const bot = a.action === "memory.add" && a.botId ? String(a.botId) : "";
      if (bot && !loadState().bots.some((b) => b.id === bot)) throw new ActionError(tr("That bot is gone."));
      if (bot) addBotFact(bot, fact);
      const workspace = a.action === "memory.add" && !bot ? changeMemory((memory) => addFact(memory, fact)) : readWorkspaceFiles();
      return NextResponse.json({ state: slimState(loadState()), workspace, id: "memory" });
    }
    if (a.action === "chat.export") {
      const { threads } = loadState();
      const chats = threads.filter((t) => isPersonal(t) && !t.incognito && t.messages.length);
      const text = chats.map((t) => `# ${tr(t.title)}\n\n${t.messages.filter((m) => m.role !== "system").map((m) => `**${m.role === "user" ? tr("You") : tr("Answer")}:** ${m.content}`).join("\n\n")}`).join("\n\n---\n\n");
      const file = `OpenHarness chats ${new Date().toISOString().slice(0, 19).replace(/:/g, "")}.md`;
      fs.writeFileSync(path.join(os.homedir(), "Downloads", file), text, { flag: "wx", mode: 0o600 });
      return NextResponse.json({ state: slimState(loadState()), workspace: readWorkspaceFiles(), id: file });
    }
    if (a.action === "project.addFile" && typeof a.data === "string") {
      if (a.data.length > 10_000_000) throw new ActionError(tr("This file is too big."));
      a.text = await extractText(String(a.name), Buffer.from(a.data, "base64"));
    }
    const before = a.action === "chat.deleteAll" ? loadState().threads.map((t) => t.id) : [];
    const { state, id } = updateState((s) => {
      const made = applyPersonal(s, a, { now: Date.now(), id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, custom: customIds() });
      if (a.action === "project.addFile") writeProjectFile(String(a.id), made, String(a.text));
      // Ideas outlive their project; only the link goes.
      if (a.action === "project.delete") for (const i of s.ideas) if (i.projectId === made) delete i.projectId;
      return { state: s, id: made };
    });
    // After saving, so a crash never leaves a project that points at missing files.
    if (a.action === "chat.delete") stopWarm(String(a.id));
    before.forEach(stopWarm); // a warm process still remembers its chat
    if (a.action === "bot.delete") taskStore.update((t) => t.tasks.filter((x) => x.botId === id).forEach((x) => (x.enabled = false))); // they would only fail
    // Deleting a bot or a project takes chats along; an answer of one of those stops too.
    for (const r of listRuns()) if (!state.threads.some((t) => t.id === r.threadId)) stopWarm(r.threadId);
    if (a.action === "project.removeFile") fs.rmSync(projectFilePath(String(a.id), id), { force: true });
    if (a.action === "project.delete") fs.rmSync(projectFilePath(id), { recursive: true, force: true });
    return NextResponse.json({ state: slimState(state), workspace: readWorkspaceFiles(), id });
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: err instanceof ActionError || err instanceof SyntaxError ? 400 : 500 });
  }
}
