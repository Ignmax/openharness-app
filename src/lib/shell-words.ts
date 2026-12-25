// Reads a command line the way a shell does: quotes, backslashes, $'…', known variables and {a,b} are resolved, so
// `cat .e""nv` and `cat ./\.env` give the same word as `cat .env`. Never runs anything. No "@/" imports (node --test).
const ANSI: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "", b: "", e: "", f: "", v: "" };

function ansi(s: string): string {
  return s.replace(/\\(?:x([0-9a-f]{1,2})|u([0-9a-f]{1,4})|U([0-9a-f]{1,8})|([0-7]{1,3})|([\s\S]))/gi, (_, x, u, U, o, c) => {
    const code = x || u || U ? parseInt(x || u || U, 16) : o ? parseInt(o, 8) : -1;
    if (code >= 0) return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    return ANSI[c] ?? c;
  });
}

// `{a,b}` becomes one word per choice. A range or a very large list becomes `*`, which the caller checks as a glob.
export function braces(word: string): string[] {
  let out = [word];
  for (let i = 0; i < 16; i++) {
    const next = out.flatMap((w) => {
      const m = /\{([^{}]*(?:,|\.\.)[^{}]*)\}/.exec(w);
      if (!m) return [w];
      const fill = m[1].includes(",") ? m[1].split(",") : ["*"];
      return fill.map((f) => w.slice(0, m.index) + f + w.slice(m.index + m[0].length));
    });
    if (next.length > 64) return [word.replace(/\{.*\}/, "*")];
    if (next.length === out.length && next.every((w, j) => w === out[j])) break;
    out = next;
  }
  return out;
}

// One list of words per simple command. Redirections only split words, so their files are words too.
export function shellCommands(cmd: string, home: string, vars = new Map<string, string>()): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word: string | null = null;
  const endWord = () => {
    if (word === null) return;
    const set = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(word);
    if (set) vars.set(set[1], set[2]);
    words.push(...braces(word));
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  // $NAME and ${NAME…}: the value when this command line sets it, else the default, else empty as in a shell.
  const variable = (at: number): [string, number] | null => {
    const m = /^\$(?:\{(\w+)(?::?[-=+]([^}]*))?[^}]*\}|([A-Za-z_]\w*|[0-9@*#?!-]))/.exec(cmd.slice(at, at + 400));
    if (!m) return null;
    const name = m[1] ?? m[3];
    return [vars.get(name) ?? (name === "HOME" ? home : name === "PWD" ? "." : (m[2] ?? "")), m[0].length];
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === "\\") {
      if (cmd[++i] !== "\n") word = (word ?? "") + (cmd[i] ?? "");
    } else if (c === "'" || (c === "$" && cmd[i + 1] === "'")) {
      const raw = c === "$";
      const from = i + (raw ? 2 : 1);
      let end = from;
      while (end < cmd.length && cmd[end] !== "'") end += raw && cmd[end] === "\\" ? 2 : 1;
      const text = cmd.slice(from, end);
      word = (word ?? "") + (raw ? ansi(text) : text);
      i = end;
    } else if (c === '"') {
      word ??= "";
      for (i++; i < cmd.length && cmd[i] !== '"'; i++) {
        const v = cmd[i] === "$" ? variable(i) : null;
        if (v) {
          word += v[0];
          i += v[1] - 1;
        } else if (cmd[i] === "\\" && /["$`\\\n]/.test(cmd[i + 1] ?? "")) {
          if (cmd[++i] !== "\n") word += cmd[i];
        } else word += cmd[i];
      }
    } else if (c === "$" && cmd[i + 1] !== "(") {
      const v = variable(i);
      if (v) {
        word = (word ?? "") + v[0];
        i += v[1] - 1;
      } else if (cmd[i + 1] !== '"') word = (word ?? "") + c;
    } else if (c === "#" && word === null) {
      // A comment may hold a lone quote that would hide the next line, so it is read on its own.
      const end = cmd.indexOf("\n", i);
      const line = cmd.slice(i + 1, end < 0 ? undefined : end);
      endCommand();
      out.push(...shellCommands(line, home, new Map(vars)));
      i = end < 0 ? cmd.length : end;
    } else if (/[;|&\n()`$]/.test(c)) endCommand();
    else if (/[\s<>]/.test(c)) endWord();
    else word = (word ?? "") + c;
  }
  endCommand();
  return out;
}
