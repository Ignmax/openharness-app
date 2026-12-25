// Small, safe Markdown parser for chat answers. Pure (no React, no "@/" imports) so node --test can load it.
// It only builds plain objects with text; src/components/Markdown.tsx turns them into React elements.
// There is no HTML node type, so "<script>" always stays visible text.

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "del"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "br" };

export type ListItem = { depth: number; c: Inline[] };

export type Block =
  | { type: "para"; c: Inline[] }
  | { type: "heading"; level: number; c: Inline[] }
  | { type: "code"; lang: string; text: string; open: boolean }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "quote"; c: Inline[] }
  | { type: "table"; head: Inline[][]; rows: Inline[][][] }
  | { type: "hr" };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w#+.-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED = /^(\s*)(\d{1,9})[.)]\s+(.*)$/;
const HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Only absolute http(s) links survive; everything else (javascript:, data:, relative) becomes plain text. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!/^https?:\/\//i.test(href) || /[\s\u0000-\u001f]/.test(href)) return null;
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function isBlockStart(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    BULLET.test(line) ||
    ORDERED.test(line) ||
    QUOTE.test(line) ||
    (line.includes("|") && next !== undefined && TABLE_SEP.test(next))
  );
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

/** Joins lines with explicit line breaks (chat text uses single newlines on purpose). */
function inlineLines(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((line, i) => {
    if (i > 0) out.push({ t: "br" });
    out.push(...parseInline(line));
  });
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      let open = true;
      i++;
      while (i < lines.length) {
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) {
          open = false;
          i++;
          break;
        }
        body.push(lines[i]);
        i++;
      }
      // An unclosed fence (still streaming) runs to the end of the text instead of breaking the layout.
      blocks.push({ type: "code", lang: fence[2] || "", text: body.join("\n"), open });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, c: parseInline(heading[2]) });
      i++;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line).map((cell) => parseInline(cell));
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitRow(lines[i]).map((cell) => parseInline(cell)));
        i++;
      }
      blocks.push({ type: "table", head, rows });
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        body.push(QUOTE.exec(lines[i])![1]);
        i++;
      }
      blocks.push({ type: "quote", c: inlineLines(body) });
      continue;
    }

    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    if (bullet || ordered) {
      const isOrdered = !bullet;
      const items: ListItem[] = [];
      const start = ordered ? Number(ordered[2]) : 1;
      while (i < lines.length) {
        const b = BULLET.exec(lines[i]);
        const o = ORDERED.exec(lines[i]);
        const m = b || o;
        if (m && !!o === isOrdered) {
          // shortcut: nesting is shown as indentation only (no sub-lists), enough for chat answers.
          const depth = Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2));
          items.push({ depth, c: parseInline(b ? b[2] : o![3]) });
          i++;
        } else if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) {
          // Indented continuation line belongs to the previous item.
          items[items.length - 1].c.push({ t: "br" }, ...parseInline(lines[i].trim()));
          i++;
        } else if (!lines[i].trim() && i + 1 < lines.length && (isOrdered ? ORDERED : BULLET).test(lines[i + 1])) {
          i++; // a blank line between items keeps one list
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered: isOrdered, start, items });
      continue;
    }

    const para: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i], lines[i + 1])) {
      para.push(lines[i]);
      i++;
    }
    blocks.push({ type: "para", c: inlineLines(para) });
  }

  return blocks;
}

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);
const isSpace = (ch: string | undefined) => !ch || /\s/.test(ch);

function pushText(out: Inline[], v: string) {
  if (!v) return;
  const last = out[out.length - 1];
  if (last && last.t === "text") last.v += v;
  else out.push({ t: "text", v });
}

/** Finds the closing delimiter for an emphasis run that opens at `from`. */
function findClose(s: string, delim: string, from: number): number {
  let j = from;
  while (j < s.length) {
    if (s[j] === "\\") {
      j += 2;
      continue;
    }
    if (s[j] === "`") {
      const run = /^`+/.exec(s.slice(j))![0];
      const end = s.indexOf(run, j + run.length);
      j = end < 0 ? j + run.length : end + run.length;
      continue;
    }
    if (s[j] === delim[0]) {
      // Only a run of exactly the delimiter's length closes it ("**" never closes a single "*").
      let run = 1;
      while (s[j + run] === delim[0]) run++;
      if (run === delim.length && !isSpace(s[j - 1]) && !(delim === "_" && isWordChar(s[j + 1]))) return j;
      j += run;
      continue;
    }
    j++;
  }
  return -1;
}

export function parseInline(s: string, depth = 0): Inline[] {
  // Deeply nested markers (only in odd or hostile input) stop as plain text, without loose "**".
  if (depth > 6) return s ? [{ t: "text", v: s.replace(/\*\*/g, "") }] : [];
  const out: Inline[] = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];

    if (ch === "\\" && i + 1 < s.length && /[\\`*_{}[\]()#+\-.!|~>]/.test(s[i + 1])) {
      pushText(out, s[i + 1]);
      i += 2;
      continue;
    }

    if (ch === "`") {
      const run = /^`+/.exec(s.slice(i))![0];
      const end = s.indexOf(run, i + run.length);
      if (end > 0) {
        out.push({ t: "code", v: s.slice(i + run.length, end).replace(/^ (.*) $/, "$1") });
        i = end + run.length;
        continue;
      }
      // Unclosed (still streaming): show the rest as code instead of a loose backtick.
      if (run.length === 1 && i + 1 < s.length) {
        out.push({ t: "code", v: s.slice(i + 1) });
        break;
      }
      pushText(out, run);
      i += run.length;
      continue;
    }

    if (ch === "[") {
      const m = /^\[((?:[^\[\]\\]|\\.)*)\]\(\s*<?([^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)>?(?:\s+"[^"]*")?\s*\)/.exec(s.slice(i));
      if (m) {
        const href = safeHref(m[2]);
        const label = parseInline(m[1], depth + 1);
        if (href) out.push({ t: "link", href, c: label.length ? label : [{ t: "text", v: href }] });
        else for (const n of label) n.t === "text" ? pushText(out, n.v) : out.push(n);
        i += m[0].length;
        continue;
      }
    }

    if ((ch === "h" || ch === "H") && !isWordChar(s[i - 1])) {
      const m = /^https?:\/\/[^\s<>"'`]+/i.exec(s.slice(i));
      if (m) {
        // Trailing punctuation belongs to the sentence; a ")" only to the URL when it closes a "(" in it.
        const strip = (u: string) => u.replace(/[.,:;!?'"\]}]+$/, "");
        let url = strip(m[0]);
        const count = (u: string, c: string) => u.split(c).length - 1;
        while (url.endsWith(")") && count(url, ")") > count(url, "(")) url = strip(url.slice(0, -1));
        const href = safeHref(url);
        if (href) {
          out.push({ t: "link", href, c: [{ t: "text", v: url }] });
          i += url.length;
          continue;
        }
      }
    }

    if (ch === "~" && s[i + 1] === "~") {
      const end = s.indexOf("~~", i + 2);
      if (end > i + 2) {
        out.push({ t: "del", c: parseInline(s.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    if (ch === "*" || ch === "_") {
      const double = s[i + 1] === ch;
      const delim = double ? ch + ch : ch;
      const after = s[i + delim.length];
      const canOpen = !isSpace(after) && !(ch === "_" && isWordChar(s[i - 1]));
      if (canOpen) {
        const close = findClose(s, delim, i + delim.length);
        if (close > i + delim.length) {
          const inner = parseInline(s.slice(i + delim.length, close), depth + 1);
          out.push(double ? { t: "strong", c: inner } : { t: "em", c: inner });
          i = close + delim.length;
          continue;
        }
        if (double && close < 0) {
          // Unclosed "**" (still streaming, or a typo): bold to the end, never a loose "**" on screen.
          const rest = s.slice(i + 2);
          if (rest) out.push({ t: "strong", c: parseInline(rest, depth + 1) });
          break;
        }
      }
      if (double && ch === "*") {
        // A "**" that cannot open (e.g. "a ** b" or a trailing "**") is dropped: never a loose "**" on screen.
        i += 2;
        continue;
      }
      pushText(out, ch);
      i++;
      continue;
    }

    pushText(out, ch);
    i++;
  }

  return out;
}

/** Plain one-line text for previews (search, sidebar): no Markdown markers. */
export function toPlainText(src: string): string {
  const parts: string[] = [];
  const walk = (nodes: Inline[]) => {
    for (const n of nodes) {
      if (n.t === "text" || n.t === "code") parts.push(n.v);
      else if (n.t === "br") parts.push(" ");
      else walk(n.c);
    }
  };
  for (const b of parseMarkdown(src)) {
    if (b.type === "code") parts.push(b.text);
    else if (b.type === "list") b.items.forEach((it) => (walk(it.c), parts.push(" ")));
    else if (b.type === "table") [b.head, ...b.rows].forEach((r) => r.forEach((c) => (walk(c), parts.push(" "))));
    else if (b.type !== "hr") walk(b.c);
    parts.push(" ");
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}
