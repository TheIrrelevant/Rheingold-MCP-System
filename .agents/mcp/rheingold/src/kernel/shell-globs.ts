/*
 * ---metadata---
 * type: app-source
 * @description: What one word of a shell line can stand for (GFU-09): the words of a brace list, the files a glob takes, and the forms of zsh written as sh knows them. The guards ask it whether a word reaches a file they guard. Pure.
 * @layer: shared
 * @depends: kernel/shell-signs.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: a word without braces costs one look (GFU-10)
 */
import { unescaped } from "./shell-signs.ts";
/** Stand for the signs of a brace list the shell reads, those outside of quotes. */
export const BRACES: Readonly<Record<string, string>> = { "{": "\u0005", ",": "\u0006", "}": "\u0007" };
/** Most words have none of them. */
const typed = (word: string): string => (/[\u0005-\u0007]/.test(word) ? word.replaceAll("\u0005", "{").replaceAll("\u0006", ",").replaceAll("\u0007", "}") : word);
/** Of more words, or of more signs in them, a line cannot be followed. */
const MOST_WORDS = 1024;
const MOST_SIGNS = 1_000_000;

/** A longer range stands for anything. */
const MOST_NUMBERS = 64;
/** The words of {1..12}, {01..12}, {a..e}; undefined for any other text. */
function range(inner: string): string[] | undefined {
  const [, from, to, step] = /^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])(?:\.\.-?(\d+))?$/.exec(inner) ?? [];
  if (from === undefined || /\d/.test(from) !== /\d/.test(to)) return undefined;
  const digits = /\d/.test(from);
  const [a, b] = digits ? [Number(from), Number(to)] : [from.charCodeAt(0), to.charCodeAt(0)];
  const by = Math.max(1, Number(step ?? 1));
  const count = Math.floor(Math.abs(b - a) / by) + 1;
  if (count > MOST_NUMBERS) return ["*"];
  const wide = /^-?0\d/.test(from) || /^-?0\d/.test(to) ? Math.max(from.length, to.length) : 0;
  return Array.from({ length: count }, (_, i) => a + (b < a ? -i : i) * by).map((n) => (digits ? String(n).padStart(wide, "0") : String.fromCharCode(n)));
}

/** The words a word with marked braces becomes; a brace that is no list stays as typed. Too many words cost the whole budget, so a guard refuses the line; who has none reads the word as typed, and every piece of it. */
export function braced(word: string, spend: (signs: number) => void = () => {}): string[] {
  if (!word.includes("\u0005")) return [typed(word)];
  /** For every open brace: its parts before the last comma, and the words of the part that is read. */
  const open: Array<{ parts: string[][]; words: string[] }> = [];
  let words = [""];
  let signs = 0;
  const put = (more: readonly string[]): boolean => {
    if (words.length * more.length > MOST_WORDS) return false;
    words = more.length === 1 ? words.map((one) => one + more[0]) : words.flatMap((one) => more.map((end) => one + end));
    return (signs += words.length * more.reduce((sum, one) => sum + one.length, 0)) <= MOST_SIGNS;
  };
  /** Ends the innermost brace: a list gives the words of its parts, anything else the text it is. */
  const end = (closed: boolean): boolean => {
    const { parts, words: before } = open.pop() as (typeof open)[number];
    const last = words;
    const some = closed ? (parts.length ? [...parts.flat(), ...last] : last.length === 1 ? range(last[0]) : undefined) : undefined;
    words = before;
    return some ? put(some) : [...parts, last].every((part, i) => put([i ? "," : "{"]) && put(part)) && put([closed ? "}" : ""]);
  };
  const read = (): boolean => {
    for (const piece of word.split(/([\u0005-\u0007])/)) {
      if (piece === "\u0005") [open[open.length], words] = [{ parts: [], words }, [""]];
      else if (piece === "\u0006" && open.length) {
        open[open.length - 1].parts.push(words);
        words = [""];
      } else if (piece === "\u0007" && open.length) {
        if (!end(true)) return false;
      } else if (!put([typed(piece)])) return false;
    }
    while (open.length) if (!end(false)) return false;
    return true;
  };
  if (!read()) return spend(Infinity), [...new Set([typed(word), ...typed(word).split(/[{},]+/).filter(Boolean)])];
  spend(signs);
  return [...new Set(words)];
}

/** The bracket that closes the one at `open`, quotes skipped; -1 without one. */
function closes(text: string, open: number): number {
  for (let i = open, depth = 0; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "'") i = (text.indexOf("'", i + 1) + 1 || text.length + 1) - 1;
    else if (text[i] === '"') i = unescaped(text, i + 1, '"');
    else if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && (depth -= 1) === 0) return i;
  }
  return -1;
}

/** Where zsh takes a list in brackets: after the names of a loop; and every shell for an array. */
const LISTS = /\b(?:foreach|for|select)((?:[ \t]+\w+){1,20})[ \t]*\(|(?:\b(?:local|declare|typeset|export|readonly)[ \t]+(?:-\w+[ \t]+){0,5})?\b([A-Za-z_]\w*)\+?=\(/g;
/** Each open bracket that never closes is read to the end of the text. */
const MOST_OPEN = 20;

/** Loops and arrays with their list after `in`; an array is a loop that does nothing, so its name has every value. */
function lists(text: string): string {
  let out = "";
  let from = 0;
  let lost = 0;
  LISTS.lastIndex = 0;
  for (let found = LISTS.exec(text); found && lost < MOST_OPEN; found = LISTS.exec(text)) {
    const end = closes(text, LISTS.lastIndex - 1);
    if (end < 0) {
      lost += 1;
      continue;
    }
    const list = text.slice(LISTS.lastIndex, end).replaceAll("\n", " ");
    out += text.slice(from, found.index) + (found[1] === undefined ? `for ${found[2]} in ${list}; do true; done;` : `for${found[1]} in ${list};`);
    LISTS.lastIndex = from = end + 1;
  }
  return out + text.slice(from);
}

/** A group and a range of numbers in a pattern: a(b|c), a(b), <1-12>. */
const CHOICE = /(?<![$<>=])\([^()\s;&<>$`'"^\\+]+\)(?=[\w./*?[~-])|(?<=[\w./*?\]~-])\([^()\s;&<>$`'"^\\+]+\)|<\d*-\d*>/g;
const MOST_NESTED = 4;

/** A line with the forms only zsh knows written as every shell does: a loop with its list in brackets, also over $1, a command right after a condition, `always`, groups in a pattern. Arrays go with them. */
export function plainForms(text: string): string {
  let out = lists(text)
    .replace(/\]\](?=[ \t]+[^\s;&|)}])/g, "]];")
    .replace(/\}\s*\balways\s*\{/g, "}; {")
    .replace(/\$\{(\w+)\[[@*]\]\}/g, "$${$1}");
  if (/\bfor[ \t]+\d+ in /.test(out)) out = out.replace(/\bfor[ \t]+(\d+) in /g, "for _$1 in ").replace(/\$(?:(\d)|\{(\d+)\})/g, (_all, bare?: string, braces?: string) => `\${_${bare ?? braces}}`);
  for (let i = 0; i < MOST_NESTED; i += 1) out = out.replace(CHOICE, "*");
  return out;
}

export const GLOB = /[*?[]/;
export const partsOf = (path: string): string[] => path.toLowerCase().split("/").filter((part, i, all) => part !== "" && part !== "." && !(part === "**" && all[i - 1] === "**"));

export function fits(part: string, name: string): boolean {
  if (!GLOB.test(part)) return part === name;
  // As the shell: a glob takes a hidden name only when it starts with the dot itself.
  if (name.startsWith(".") && !part.startsWith(".")) return false;
  // A set counts as any sign, but for one of plain signs: names are compared without their letter case, and shells read the rest in more than one way.
  const body = part.replace(/\[[!^]?\]?(?:\[[:.=][^\]]*\]|[^\]])*\]+/g, (set) => (/^\[[\w.-]+\]$/.test(set) ? set : "?")).replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\?/g, ".");
  try {
    return new RegExp(`^${body}$`).test(name);
  } catch {
    return part === name;
  }
}

/** Where a spot lies against a folder: in it (or it), above it, or elsewhere. Letter case does not count; `**` stands for any depth without hidden folders. */
export function reach(spot: string, folder: string): "inside" | "above" | undefined {
  const [at, to] = [partsOf(spot), partsOf(folder)];
  if (at[0] === "..") return at.every((part) => part === "..") ? "above" : undefined;
  const from = (i: number, j: number): "inside" | "above" | undefined => {
    if (j === to.length) return "inside";
    if (i === at.length) return "above";
    if (at[i] === "**") return from(i + 1, j) ?? (to[j].startsWith(".") ? undefined : from(i, j + 1));
    return fits(at[i], to[j]) ? from(i + 1, j + 1) : undefined;
  };
  return from(0, 0);
}
