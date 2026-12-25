// Ideas for Personal, Code or both, each optionally linked to one project. No "@/" imports: node --test loads this.
import type { IdeaItem, OpenMuseState } from "../types";
import { tr } from "../i18n.ts";

export class IdeaError extends Error {}
const SCOPES = ["personal", "code", "both"] as const;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export const listIdeas = (ideas: IdeaItem[]) => ideas.map((i) => ({ ...i, scope: i.scope ?? ("personal" as const) }));

export function applyIdea(s: Pick<OpenMuseState, "ideas" | "projects">, a: Record<string, unknown>, id: string): string {
  const found = () => {
    const i = s.ideas.find((x) => x.id === (a.id ?? a.ideaId));
    if (!i) throw new IdeaError(tr("This idea no longer exists."));
    return i;
  };
  const scope = SCOPES.find((x) => x === a.scope);
  const exists = (p: unknown) => s.projects.some((x) => x.id === p);
  const link = (i: IdeaItem) => {
    // A deleted project leaves its link behind; drop it on save, also when the form sends it back.
    const gone = i.projectId && !exists(i.projectId) ? i.projectId : undefined;
    if (gone) delete i.projectId;
    if (!("projectId" in a)) return;
    if (!a.projectId || a.projectId === gone) delete i.projectId;
    else if (exists(a.projectId)) i.projectId = String(a.projectId);
    else throw new IdeaError(tr("This project no longer exists."));
  };
  switch (a.action) {
    case "create": {
      const title = str(a.title, 80);
      if (!title) throw new IdeaError(tr("Give the idea a name."));
      const idea: IdeaItem = { id: `i${id}`, section: "main", icon: "star", title, description: str(a.description, 2000), steps: [], toolsRequired: [], scope: scope ?? "personal" };
      link(idea);
      s.ideas.unshift(idea);
      return idea.id;
    }
    case "update":
    case "link": {
      const i = found();
      if (str(a.title, 80)) i.title = str(a.title, 80);
      if (typeof a.description === "string") i.description = str(a.description, 2000);
      if (scope) i.scope = scope;
      link(i);
      return i.id;
    }
    case "delete":
    case "dismiss": {
      const i = found();
      s.ideas = s.ideas.filter((x) => x !== i);
      return i.id;
    }
    default:
      throw new IdeaError(tr("Unknown ideas action."));
  }
}
