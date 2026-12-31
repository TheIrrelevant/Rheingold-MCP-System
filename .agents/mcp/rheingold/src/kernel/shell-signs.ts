/*
 * ---metadata---
 * type: app-source
 * @description: The small signs of shell text the tokenizer needs: $'...' strings, the next sign that is not escaped, where an arithmetic expression ends, the operator of a heredoc or a redirect; and what kernel/shell-follow.ts puts into it: names a command prints, values with their variables. Pure.
 * @layer: shared
 * @depends: kernel/shell-command.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: >&! and >&| of zsh (GFU-09)
 */

import { baseName } from "./shell-command.ts";

/** What a text can be rewritten at: a variable, a substitution, or a body the shell expands (a heredoc, an arithmetic expression). `inner`: the name or the command; `quoted`: the double quote or the body it stands in, or nothing. */
export interface Span {
  start: number;
  end: number;
  kind: "name" | "group" | "body";
  inner: string;
  quoted: "" | '"' | "<";
}

/** A heredoc: the line that ends it, `<<-`, and whether the shell expands its body. */
export interface Heredoc {
  tag: string;
  tabs: boolean;
  plain: boolean;
}
/** The operator with its whole word: quoted parts, escaped signs and bare ones. */
const HEREDOC = /<<(-?)(?:[ \t]|\\\n)*((?:\$'(?:[^'\\]|\\[\s\S])*'|'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]|[^\s;&|<>()'"`\\])+)/y;
const QUOTED = /\$'((?:[^'\\]|\\[\s\S])*)'|'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/g;
const ANSI: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", f: "\f", v: "\v" };

/** An escaped sign; a line break is none, it goes with its backslash. */
const joined = (_all: string, sign: string): string => (sign === "\n" ? "" : sign);

/** The heredoc whose operator stands at `at`, and the index after it; undefined for a here-string or any other sign. */
export function heredocAt(text: string, at: number): (Heredoc & { end: number }) | undefined {
  HEREDOC.lastIndex = at;
  const found = text.startsWith("<<<", at) ? null : HEREDOC.exec(text);
  if (!found) return undefined;
  const tag = found[2].replace(QUOTED, (_all, ansi?: string, single?: string, double?: string, sign?: string) => (ansi !== undefined ? ansiText(ansi) : single ?? double?.replace(/\\([\\"$`]|\n)/g, joined) ?? joined("", sign ?? "")));
  return { tag, tabs: found[1] === "-", plain: !/['"\\]/.test(found[2].replaceAll("\\\n", "")), end: at + found[0].length };
}

/** The body of a heredoc that begins at `from`, the index after its last line, and whether that line is there. */
export function heredocBody(text: string, from: number, { tag, tabs, plain }: Heredoc): { body: string; end: number; closed: boolean } {
  const lines: string[] = [];
  let at = from;
  const next = () => {
    const end = (text.indexOf("\n", at) + 1 || text.length + 1) - 1;
    const line = text.slice(at, end);
    at = end + 1;
    return line;
  };
  while (at < text.length) {
    let line = next();
    // A body the shell expands joins a line that ends in a backslash with the next one, before it looks for the end.
    while (plain && /(?:^|[^\\])(?:\\\\)*\\$/.test(line) && at < text.length) line = line.slice(0, -1) + next();
    if ((tabs ? line.replace(/^\t+/, "") : line) === tag) return { body: lines.join("\n"), end: at, closed: true };
    lines.push(line);
  }
  return { body: lines.join("\n"), end: at, closed: false };
}

/** The text of a $'...' string. */
export const ansiText = (raw: string): string =>
  raw.replace(/\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|([0-7]{1,3})|([\s\S]))/g, (_all, hex?: string, wide?: string, octal?: string, sign = "") =>
    hex ?? wide ? String.fromCharCode(parseInt((hex ?? wide) as string, 16)) : octal ? String.fromCharCode(parseInt(octal, 8)) : ANSI[sign] ?? sign);

const NAME = /\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/y;
/** The variable $NAME or ${NAME} at `at`, and the index after it. */
export function nameAt(text: string, at: number): { name: string; end: number } | undefined {
  NAME.lastIndex = at;
  const found = NAME.exec(text);
  return found ? { name: found[1] ?? found[2], end: at + found[0].length } : undefined;
}

/** Index of the next `end` that is not escaped, or the length of the text. */
export function unescaped(text: string, from: number, end: string): number {
  let i = from;
  while (i < text.length && text[i] !== end) i += text[i] === "\\" ? 2 : 1;
  return Math.min(i, text.length);
}

/** The end of an arithmetic expression whose two brackets open at `at`, or -1 when they are those of commands. */
export function arithmeticEnd(text: string, at: number): number {
  const open: number[] = [];
  for (let i = at; i < text.length; i += 1) {
    if (text[i] === "(") open.push(i);
    else if (text[i] === ")" && open.pop() === at + 1) return text[i + 1] === ")" ? i + 2 : -1;
  }
  return -1;
}

/** The output redirect at `at`: `>`, `>>`, `&>`, `>|`, `>!` of zsh, `>&`, `>&|` and `>&!` of zsh. `file`: a file name follows, not a descriptor that is copied. */
export function redirectAt(text: string, at: number): { end: number; file: boolean } {
  const sign = /^&?>>?[|!]?/.exec(text.slice(at, at + 5))?.[0].length ?? 1;
  const copy = /^&(?:(?:\d+-?|-)(?=[\s;&|<>()'"`]|$)|[|!])?/.exec(text.slice(at + sign, at + sign + 20))?.[0] ?? "";
  return { end: at + sign + copy.length, file: !/[\d-]/.test(copy) };
}

/** A value as one word of the shell. */
export const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

/** The names a command prints that is only given them; undefined for any other command. */
export function namesOf([name = "", ...args]: readonly string[]): string[] | undefined {
  const files = args.filter((arg) => !arg.startsWith("-") && !arg.startsWith("<heredoc:"));
  switch (baseName(name)) {
    case "pwd":
      return ["$PWD"];
    case "echo": case "print": case "ls": case "realpath": case "readlink":
      return files;
    case "grep": case "egrep": case "rg":
      return args.some((arg) => /^-[a-zA-Z]*[lL]|^--files/.test(arg)) ? files : undefined;
    case "printf":
      return files[0]?.includes("%") ? files.slice(1) : files;
    case "find": {
      const start = args.findIndex((arg) => !/^-(?:[EHLPXdfsx]+|O\d|-)$/.test(arg));
      const rest = args.slice(Math.max(0, start));
      const first = rest.findIndex((arg) => /^[-(!]/.test(arg));
      const roots = rest.slice(0, first < 0 ? rest.length : first);
      const names = args.filter((_arg, i) => /^-i?(?:name|path|wholename)$/.test(args[i - 1] ?? ""));
      return names.length ? (roots.length ? roots : ["."]).flatMap((root) => names.map((wanted) => `${root.replace(/\/+$/, "")}/${wanted}`)) : roots;
    }
  }
  return undefined;
}

/** The signs read and written for one line; a line that needs more is not followed to its end, and counts as one that writes. */
const BUDGET = 4_000_000;
/** Takes work off the budget of one line, whoever reads it: also the code it hands to a shell. */
export function budget(left = BUDGET): (signs: number) => void {
  return (signs) => {
    if ((left -= signs) < 0) throw new RangeError("too much to follow");
  };
}

/** A variable anywhere in a value. */
export const REFERENCE = /\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/;
/** A value with the variables in it that are known, in every combination up to `most`; `spend` is told the work. */
export function filled(value: string, known: Pick<ReadonlyMap<string, readonly string[]>, "get">, most: number, spend: (signs: number) => void): string[] {
  let made = [""];
  let rest = value;
  for (let found = REFERENCE.exec(rest); found; found = REFERENCE.exec(rest)) {
    const [typed, bare, braced] = found;
    const before = rest.slice(0, found.index);
    made = made.flatMap((start) => (known.get(bare ?? braced) ?? [typed]).map((end) => start + before + end)).slice(0, most);
    rest = rest.slice(found.index + typed.length);
    // What was made is what costs: a value that doubles itself grows fast.
    spend(made.reduce((sum, one) => sum + one.length + 1, 0));
  }
  return made.map((start) => start + rest);
}

/** A shell or eval runs text of its own; there a variable has its value in single quotes too. */
export const RUNS_TEXT = /(?:^|[\s;&|(/])(?:(?:ba|z|da|k)?sh|eval)\s/;
export const everywhere = (text: string, value: ReadonlyMap<string, string>, spend: (signs: number) => void): string =>
  text.replace(/\$(?:(\w+)|\{(\w+)\})/g, (typed, bare?: string, braced?: string) => {
    const known = value.get(bare ?? braced ?? "");
    spend(known?.length ?? 0);
    return known === undefined || known.includes("'") ? typed : known;
  });

/** Word that stands for a heredoc body; it carries the body's text when the caller wants to inspect it. */
export function heredocWord(body: string): string {
  return `<heredoc:${body}>`;
}

const HEREDOC_SIGN = /<<-?[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g;

/** Nobody but a shim of the tests imports this one since GFU-07; it goes when that shim may change. Replaces each heredoc operator with one quoted placeholder word and drops the body lines. */
export function stripHeredocs(command: string): string {
  const lines = command.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const ends: string[] = [];
    const bodies: string[][] = [];
    let line = lines[i].replace(HEREDOC_SIGN, (match, _q, tag: string, at: number, all: string) => {
      if (all[at + 2] === "<" || all[at - 1] === "<") {
        return match; // `<<<` is a here-string, not a heredoc.
      }
      ends.push(tag);
      bodies.push([]);
      return `\u0000${ends.length - 1}\u0000`;
    });
    for (let h = 0; h < ends.length; h += 1) {
      while (i + 1 < lines.length && lines[i + 1].trim() !== ends[h]) {
        bodies[h].push(lines[(i += 1)]);
      }
      i += 1; // the terminator line
    }
    line = line.replace(/\u0000(\d+)\u0000/g, (_m, n: string) => ` '${heredocWord(bodies[Number(n)].join("\n")).replace(/'/g, "")}' `);
    out.push(line);
  }
  return out.join("\n");
}
