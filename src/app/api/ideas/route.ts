import { NextResponse } from "next/server";
import { loadState, updateState } from "@/lib/store";
import { sanitizeErrorMessage } from "@/lib/security";
import { slimThread } from "@/lib/slim";
import { applyIdea, IdeaError, listIdeas } from "@/lib/projects/ideas";
import { locale, mark, tr } from "@/lib/i18n";

export async function GET() {
  return NextResponse.json({ items: listIdeas(loadState().ideas) });
}

export async function POST(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const body = (await req.json()) as Record<string, unknown> & { action: string; ideaId?: string };

    if (body.action === "run_in_chat" && body.ideaId) {
      const idea = loadState().ideas.find((i) => i.id === body.ideaId);
      if (!idea) return NextResponse.json({ error: tr("Idea not found.") }, { status: 404 });
      const threadId = `side-idea-${Date.now()}`;
      const newThread = {
        id: threadId,
        title: idea.title.slice(0, 28),
        kind: "side" as const,
        updatedAt: mark("Just now"),
        messages: [
          {
            id: `im-1-${Date.now()}`,
            role: "user" as const,
            content: tr("Continue with this idea: {title}\n\n{description}", { title: idea.title, description: idea.description }),
            timestamp: new Date().toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" }),
          },
          {
            id: `im-2-${Date.now()}`,
            role: "assistant" as const,
            content: tr('I started a side chat for "{title}". Here is the plan:\n{steps}\n\nLet me know when I can start on step 1.', { title: idea.title, steps: idea.steps.map((s, i) => `${i + 1}. ${s}`).join("\n") }),
            timestamp: new Date().toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" }),
          },
        ],
      };
      const threads = updateState((s) => (s.threads.push(newThread), s.threads));
      return NextResponse.json({ thread: newThread, threads: threads.map(slimThread) });
    }

    // shortcut: no LLM yet, refresh returns the stored ideas until bouwstap 5
    if (body.action === "refresh") {
      return NextResponse.json({ ideas: loadState().ideas, items: listIdeas(loadState().ideas) });
    }

    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const { ideas, made } = updateState((s) => {
      const made = applyIdea(s, body, id);
      return { ideas: s.ideas, made };
    });
    // `ideas` stays next to `items`: the current screen reads it.
    return NextResponse.json({ ideas, items: listIdeas(ideas), id: made });
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: err instanceof IdeaError || err instanceof SyntaxError ? 400 : 500 });
  }
}
