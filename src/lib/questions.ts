// Questions a bot asks through claude's AskUserQuestion tool. The answers go back as `answers` in the same tool input,
// keyed by the text of the question (checked with claude -p on 23-12: your own text is accepted too).
export const ASK_TOOL = "AskUserQuestion";

export interface Question {
  header: string;
  question: string;
  options: { label: string; description?: string }[];
  multi?: boolean;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function parseQuestions(input: Record<string, unknown>): Question[] {
  const list = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : [];
  return list
    .filter((q) => q && typeof q === "object" && text(q.question, 2000))
    .slice(0, 6)
    .map((q) => ({
      header: text(q.header, 60),
      question: q.question as string, // untouched: it is the key of the answer
      options: (Array.isArray(q.options) ? (q.options as Record<string, unknown>[]) : [])
        .map((o) => ({ label: text(o?.label, 200), description: text(o?.description, 400) || undefined }))
        .filter((o, i, all) => o.label && all.findIndex((x) => x.label === o.label) === i)
        .slice(0, 9),
      multi: q.multiSelect === true,
    }));
}

// One answer for every question, or null.
export function parseAnswers(questions: Question[], v: unknown): Record<string, string> | null {
  if (!v || typeof v !== "object") return null;
  const out = Object.fromEntries(questions.map((q) => [q.question, text((v as Record<string, unknown>)[q.question], 4000)]));
  return questions.length && Object.values(out).every(Boolean) ? out : null;
}
