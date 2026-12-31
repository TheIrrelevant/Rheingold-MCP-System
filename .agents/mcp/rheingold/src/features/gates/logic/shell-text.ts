/*
 * ---metadata---
 * type: app-source
 * @description: Prepares a command line for the write rule (GAT-05b): subshells, command and process substitutions become marks with their text apart, so a `cd` in one does not lead outside of it; heredoc bodies and here-strings become marks with their text as written; comments and input redirects go, a file that is read is no argument.
 * @layer: business
 * @depends: kernel/shell-signs.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: the work is charged to the budget of the line (GFU-08)
 */

import { type Heredoc, heredocAt, heredocBody } from "../../../kernel/index.ts";

export interface ShellText {
  /** The command with marks; `$` stands before the mark of a group, so a word with one is never taken for a path. */
  text: string;
  groups: string[];
  bodies: string[];
}

/** A $'...' string, in which a quote may be escaped, or an arithmetic expression, in which << shifts. */
const WHOLE = /\$'(?:[^'\\]|\\[\s\S])*'?|\$?\(\((?:[^()'"`$\n]|\([^()'"`$\n]*\))*\)\)/y;
/** Outside of quotes: the index after such a piece at `at`, which holds no command; undefined for any other. */
function wholeEnd(text: string, at: number): number | undefined {
  WHOLE.lastIndex = at;
  const found = /[$(]/.test(text[at]) ? WHOLE.exec(text) : null;
  return found ? at + found[0].length : undefined;
}

/** The index after the ${...} at `at`, or after the double quote that ends when `end` is one: quotes in it begin and end anew, a single one only outside of double quotes. */
function parameterEnd(text: string, at: number, quoted: boolean, end = "}"): number {
  for (let i = at; i < text.length; i += 1) {
    if (text[i] === end) return i + 1;
    if (text[i] === "\\") i += 1;
    else if (text.startsWith("$(", i)) i = closing(text, i + 1).end - 1;
    else if (text.startsWith("${", i)) i = parameterEnd(text, i + 2, quoted) - 1;
    else if (text[i] === '"') i = parameterEnd(text, i + 1, true, '"') - 1;
    else if (!quoted && text.startsWith("$'", i)) i = (wholeEnd(text, i) ?? i + 1) - 1;
    else if (text[i] === "'" && !quoted) i = (text.indexOf("'", i + 1) + 1 || text.length + 1) - 1;
  }
  return text.length;
}

/** Every group named in a word. */
export const groupsIn = (word: string): number[] => [...word.matchAll(/\$\u0001(\d+)\u0001/g)].map((m) => Number(m[1]));
/** The heredoc body or here-string a word stands for. */
export const bodyOf = (shell: ShellText, word: string): string | undefined => {
  const mark = /^\u0002(\d+)\u0002$/.exec(word);
  return mark ? shell.bodies[Number(mark[1])] : undefined;
};
/** A word that is a command line itself (`bash -c`): its groups are judged already where they stand, their marks mean nothing in there. */
export const innerText = (word: string): string => word.replace(/\$\u0001\d+\u0001/g, "$_").replaceAll("\u0003", "");

/** The bodies of the heredocs opened on the line that ends at `newline`, and the index of the line break after them. */
function readBodies(text: string, newline: number, open: readonly Heredoc[]): { bodies: string[]; end: number } {
  let at = newline + 1;
  const bodies = open.map((doc) => {
    const { body, end } = heredocBody(text, at, doc);
    at = end;
    return body;
  });
  return { bodies, end: Math.min(at - 1, text.length) };
}

const startsWord = (before: string | undefined): boolean => before === undefined || /[\s;&|(]/.test(before);

/**
 * Walks shell text from `from`, quotes, comments and heredoc bodies skipped, and stops where `stop` says so.
 * Returns the index it stopped at, or the length of the text.
 */
function walk(text: string, from: number, stop: (c: string) => boolean): number {
  let quote = "";
  let open: Heredoc[] = [];
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (c === "\\" && quote !== "'") i += 1;
    else if (!quote && (i > from || c === "$") && wholeEnd(text, i)) i = (wholeEnd(text, i) as number) - 1;
    else if (quote !== "'" && text.startsWith("${", i)) i = parameterEnd(text, i + 2, quote !== "") - 1;
    else if (quote === '"' && c === "$" && text[i + 1] === "(") i = closing(text, i + 1).end - 1;
    else if (quote) quote = c === quote ? "" : quote;
    else if (c === "'" || c === '"') quote = c;
    else if (c === "#" && startsWord(text[i - 1])) i = (text.indexOf("\n", i) + 1 || text.length + 1) - 2;
    else if (c === "\n" && open.length) {
      i = readBodies(text, i, open).end - 1;
      open = [];
    } else if (c === "<" && text[i - 1] !== "<" && heredocAt(text, i)) {
      const doc = heredocAt(text, i) as Heredoc & { end: number };
      open.push(doc);
      i = doc.end - 1;
    } else if (stop(c)) return i;
  }
  return text.length;
}

/** The group that opens with the bracket at `open`: its text, and the index after it. */
function closing(text: string, open: number): { inner: string; end: number } {
  let depth = 0;
  const at = walk(text, open, (c) => {
    if (c === "(") depth += 1;
    return c === ")" && (depth -= 1) === 0;
  });
  return { inner: text.slice(open + 1, at), end: Math.min(at + 1, text.length) };
}

/** A word without its quotes. */
const unquoted = (word: string): string => word.replace(/^\$?(['"])([\s\S]*)\1$/, "$2");

/** `spend` is told the work, see budget of the kernel. */
export function shellText(line: string, spend: (signs: number) => void = () => {}): ShellText {
  const out: ShellText = { text: "", groups: [], bodies: [] };
  const group = (inner: string) => `$\u0001${out.groups.push(inner) - 1}\u0001`;
  const body = (text: string) => `\u0002${out.bodies.push(text) - 1}\u0002`;
  /** The substitutions in text the shell expands, as words of their own. */
  const expanded = (text: string): string => {
    let words = "";
    for (let at = 0; at < text.length; at += 1) {
      if (text[at] === "\\") at += 1;
      else if (text[at] === "`") {
        const inner = /^`((?:[^`\\]|\\[\s\S])*)/.exec(text.slice(at))?.[1] ?? "";
        words += ` ${group(inner.replace(/\\([\\`$])/g, "$1"))}`;
        at += inner.length + 1;
      } else if (text.startsWith("$(", at)) {
        const { inner, end } = closing(text, at + 1);
        words += ` ${group(inner)}`;
        at = end - 1;
      }
    }
    return words;
  };
  let quote = "";
  let open: Array<Heredoc & { at: number }> = [];
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    // The test for a subshell below looks through all that is written so far, some sixteen signs in the time the tokenizer takes for one.
    if (c === "(") spend(out.text.length >> 4);
    const take = (at: number) => {
      const { inner, end } = closing(line, at);
      out.text += group(inner);
      i = end - 1;
    };
    const end = quote ? undefined : wholeEnd(line, i);
    if (end !== undefined) {
      // Written out, the shared tokenizer reads it again.
      out.text += line.slice(i, end);
      i = end - 1;
    } else if (quote === "'" ? c !== "'" : quote && c !== quote && c !== "\\" && c !== "$") {
      // The shared tokenizer looks for heredocs in quotes too; a mark between the two signs keeps it off.
      out.text += c === "<" && line[i + 1] === "<" ? "<\u0003" : c;
    } else if (c === "\\" && quote !== "'") {
      out.text += c + (line[i + 1] ?? "");
      i += 1;
    } else if (c === "$" && line[i + 1] === "(" && line[i + 2] !== "(") take(i + 1);
    else if (quote || c === "'" || c === '"') {
      if (c !== "$") quote = quote ? "" : c;
      out.text += c;
    } else if (c === "#" && startsWord(line[i - 1])) i = (line.indexOf("\n", i) + 1 || line.length + 1) - 2;
    else if (c === "\n" && open.length) {
      const { bodies, end } = readBodies(line, i, open);
      open.forEach((doc, n) => {
        out.bodies[doc.at] = bodies[n];
        // Before the line break, so they run where the heredoc stands.
        if (doc.plain) out.text += `;:${expanded(bodies[n])}`;
      });
      open = [];
      out.text += "\n";
      i = end;
    } else if (/[<>]/.test(c) && line[i + 1] === "(") take(i + 1);
    else if (c === "<") {
      const doc = heredocAt(line, i);
      if (doc) {
        open.push({ ...doc, at: out.bodies.length });
        out.text += ` ${body("")} `;
        i = doc.end - 1;
        continue;
      }
      const text = line.startsWith("<<<", i);
      const start = i + (text ? 3 : line[i + 1] === "&" ? 2 : 1);
      const first = start + (/^[ \t]*/.exec(line.slice(start))?.[0].length ?? 0);
      const end = walk(line, first, (end) => /[\s;&|<>()]/.test(end));
      const word = line.slice(first, end);
      out.text += ` ${text ? body(unquoted(word)) : ""}${word.startsWith("'") ? "" : expanded(word)} `;
      i = end - 1;
    } else if (c === "(" && /(?:^|[;&|({\n!]|\b(?:do|then|else|if|while|until))\s*$/.test(out.text)) take(i);
    else out.text += c;
  }
  return out;
}
