/*
 * ---metadata---
 * type: app-source
 * @description: Tells whether a sed script or an awk program can write a file or run a command (GFU-05), with strings, patterns and comments told apart from commands. Where the versions of a program read a text differently, one reading that writes is enough; a program that cannot be read counts as writing. Pure.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: names with brackets, comments of awk end at their line (GFU-07)
 */

/** Index of the `]` that closes the set at `open`, or -1. A `]` right after the opening one or its ^ is a sign of its own, so are those of [:alpha:] and the like. */
function setEnd(text: string, open: number): number {
  let i = open + (text[open + 1] === "^" ? 2 : 1);
  if (text[i] === "]") i += 1;
  for (; i < text.length; i += 1) {
    if (text[i] === "]") return i;
    if (text[i] === "[" && /[:.=]/.test(text[i + 1] ?? "")) {
      const close = text.indexOf(`${text[i + 1]}]`, i + 2);
      if (close < 0) return -1;
      i = close + 1;
    }
  }
  return -1;
}

/** Index after the next `end` that is not escaped, or -1. `sets`: not inside [...] either. */
function after(text: string, from: number, end: string, sets: boolean): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === end) return i + 1;
    else if (sets && text[i] === "[") {
      i = setEnd(text, i);
      if (i < 0) return -1;
    }
  }
  return -1;
}

/** True for a script that writes, undefined for one that cannot be read. `label`: the signs a label goes on over. */
function readSed(script: string, sets: boolean, label: RegExp): boolean | undefined {
  let i = 0;
  const skip = (signs: RegExp) => {
    while (i < script.length && signs.test(script[i])) i += 1;
  };
  /** An address: a number, `$`, /re/ or \cREc. False when a pattern does not end. */
  const address = (): boolean => {
    if (script[i] === "/" || script[i] === "\\") {
      const start = script[i] === "/" ? i : i + 1;
      i = after(script, start + 1, script[start] ?? "", sets);
      if (i < 0) return false;
      skip(/[IM]/);
    } else skip(/[\d$~+]/);
    return true;
  };
  while (i < script.length) {
    skip(/[\s;]/);
    if (i >= script.length) break;
    if (!address()) return undefined;
    skip(/\s/);
    if (script[i] === ",") {
      i += 1;
      skip(/\s/);
      if (!address()) return undefined;
    }
    skip(/[\s!]/);
    const command = script[i] ?? "";
    i += 1;
    if (command === "s" || command === "y") {
      const delimiter = script[i] ?? "";
      i = after(script, i + 1, delimiter, sets && command === "s");
      if (i > 0) i = after(script, i, delimiter, false);
      if (delimiter === "" || i < 0) return undefined;
      if (command === "y") continue;
      skip(/[\dgpiImM]/);
      if (/[we]/.test(script[i] ?? "")) return true;
    } else if (/^[wWe]$/.test(command)) return true;
    else if (/^[aic]$/.test(command)) {
      const end = after(script, i, "\n", false);
      i = end < 0 ? script.length : end;
    } else if (/^[rR#]$/.test(command)) skip(/[^\n]/);
    else if (/^[btT:]$/.test(command)) skip(label);
    else if (/^[qQlL]$/.test(command)) skip(/[\s\d]/);
    else if (!/^[{}=dDgGhHnNpPxzF]$/.test(command)) return undefined;
  }
  return false;
}

/** A `w` command, the `w` flag of `s`, or their `e`, which runs a command in GNU sed. The sed of macOS reads sets and takes a label to the end of its line. */
export function sedWrites(script: string): boolean {
  const readings = [true, false].flatMap((sets) => [/[^;}\n]/, /[^\n]/].map((label) => readSed(script, sets, label)));
  return readings.includes(true) || readings[0] === undefined;
}

/** After these words a slash begins a pattern, after any other word it divides. */
const BEFORE_PATTERN = /^(?:print|printf|return|in|case|exit|delete|do|else)$/;
const AWK_TOKEN = /\\\r?\n|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[A-Za-z_]\w*|\+\+|--|[ \t\r]+|[\s\S]/y;

/** The program without its comments, a string as "" and a pattern as (0); undefined when one does not end. */
function awkCode(text: string, sets: boolean): string | undefined {
  let code = "";
  /** The last token is a value, so a slash divides it. */
  let value = false;
  let word = "";
  /** For every open bracket: it belongs to if, while or for, and a statement follows it. */
  const open: boolean[] = [];
  for (let i = 0; i < text.length; ) {
    AWK_TOKEN.lastIndex = i;
    const token = AWK_TOKEN.exec(text)?.[0] ?? text[i];
    if (token === "#") {
      i = text.indexOf("\n", i);
      if (i < 0) break;
      continue;
    }
    if (token === '"' || (token === "/" && !value)) {
      i = after(text, i + 1, token, sets && token === "/");
      if (i < 0) return undefined;
      code += token === '"' ? '""' : " (0) ";
      value = true;
      word = "";
      continue;
    }
    i += token.length;
    // A line that ends in a backslash goes on, but not a comment.
    code += token[0] === "\\" && token.length > 1 ? " " : token;
    // ++ and -- belong to the value before or after them.
    if (/^(?:[ \t\r]|\\\r?\n)/.test(token) || token === "++" || token === "--") continue;
    if (token === "(") open.push(/^(?:if|while|for)$/.test(word));
    if (token === ")") value = !open.pop();
    else value = token === "]" || (/^[\w.]/.test(token) && !BEFORE_PATTERN.test(token));
    word = token;
  }
  // A statement goes on after these signs at the end of a line.
  return code.replace(/([,{?:]|&&|\|\||\bdo\b|\belse\b)\s*\n/g, "$1 ");
}

/** system(), code from elsewhere (@include, @load, @f()), a pipe either way, print into a file. */
const AWK_WRITES = /\bsystem\s*\(|@|(?<!\|)\|(?!\|)|\bprintf?\b[^;}\n]*>(?!=)/;
const codesOf = (program: string) => [awkCode(program, false), awkCode(program, true)];

export function awkWrites(program: string): boolean {
  const codes = codesOf(program);
  return codes[0] === undefined || codes.some((code) => code !== undefined && AWK_WRITES.test(code));
}

/** In the names of a call: a file nobody can read there, like a variable of the shell. */
export const OPEN = "$";
/** The targets of an awk program that are one string of its own: print > "a", print | "sort", system("ls"), "date" | getline. */
const OWN_TARGETS = [/(\bprintf?\b[^;}\n>|]*)(?:>>?|\|)\s*""\s*(?=[;}\n]|$)/g, /(\b)system\s*\(\s*""\s*\)/g, /(^|[;{}(\n])\s*""\s*\|\s*getline/g];
/** True when an awk program takes the name of a file or a command from anywhere else: a field, a variable, the environment. */
export const openTargets = (program: string): boolean =>
  codesOf(program).some((code) => code === undefined || AWK_WRITES.test(OWN_TARGETS.reduce((left, own) => left.replace(own, "$1"), code)));

/** The words of a program that may be paths: its strings whole and in pieces, and the file of a `w`. A piece with `$` is a field of awk. */
export function pathsIn(program: string): string[] {
  const strings = [...program.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  // After every w, as the first one may stand in a pattern; the name goes on to the end of the line.
  const written = [...program.matchAll(/w(?=[ \t]*([^\n]+))/g)].slice(0, 500).map((m) => m[1].trim());
  // A string or a file of w is a name as it stands; a piece is only a guess, with a sign of a pattern it is none.
  const pieces = program.split(/[\s"'`;|<>(){}=,]+/).filter((piece) => /^[^-*?[$][^*?[$]*$/.test(piece));
  return [...new Set([...strings, ...written, ...pieces])].filter((word) => /\w/.test(word));
}
