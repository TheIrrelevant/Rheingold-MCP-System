/*
 * ---metadata---
 * type: app-source
 * @description: Quote-aware shell tokenizer: splits a command line into simple command segments with their words and redirect targets, also those in command substitutions, whatever quotes, brackets, comments or heredocs stand before them; heredoc bodies become one placeholder word. What never closes is judged as commands too. Pure.
 * @layer: shared
 * @depends: kernel/shell-signs.ts, kernel/shell-globs.ts, kernel/shell-pipes.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: notes what a command reads; <(...) is a word with commands of its own (GFU-10)
 */

import { braced, BRACES } from "./shell-globs.ts";
import { BEFORE_COMMAND, type Notes, pipes, type Segment } from "./shell-pipes.ts";
import { ansiText, arithmeticEnd, type Heredoc, heredocAt, heredocBody, heredocWord, nameAt, redirectAt, type Span, unescaped } from "./shell-signs.ts";

export { heredocWord, stripHeredocs } from "./shell-signs.ts";

/** Splits a command line into segments on ; & | && || newlines, subshell brackets and command substitutions. */
export const shellSegments = (text: string, spend?: (signs: number) => void, notes?: Notes): Segment[] => segments(text, false, spend, [], notes);

/** `expanded`: the text is no command line, the shell only runs the substitutions in it. `spend` is told every sign that is read, also those read again; `spans` takes what kernel/shell-follow.ts puts values in, `notes` what kernel/shell-handed.ts asks. */
export function segments(text: string, expanded: boolean, spend: (signs: number) => void = () => {}, spans: Span[] = [], notes?: Notes): Segment[] {
  spend(text.length);
  const result: Segment[] = [];
  /** One by one: a copy of the list for each of many takes too long. The place of each is one in a text of its own. */
  const take = (more: readonly Segment[]): void => more.forEach((one) => (delete notes?.get(one)?.at, result.push(one)));
  /** Where text begins that never ends: a quote, or the body of a heredoc. */
  const unclosed: number[] = [];
  /** The heredocs opened on this line, with what takes the body. */
  let open: Array<Heredoc & { take: (body: string) => void }> = [];
  let i = 0;
  /** Reads the arithmetic expression whose brackets open at `at`; false when they are those of commands. */
  const arithmetic = (at: number): boolean => {
    const end = arithmeticEnd(text, at);
    if (end < 0) return spend(text.length - at), false;
    take(segments(text.slice(at + 2, end - 2), true, spend, [], notes));
    spans.push({ start: at + 2, end: end - 2, kind: "body", inner: "", quoted: "" });
    i = end;
    return true;
  };

  /** Reads what `$` or a backtick opens at i and returns the text it leaves in the word. */
  const expansion = (quoted: boolean): string | undefined => {
    const start = i;
    const note = (kind: Span["kind"], inner: string, end: number) => void spans.push({ start, end, kind, inner, quoted: expanded ? "<" : quoted ? '"' : "" });
    const name = nameAt(text, i);
    if (name) note("name", name.name, name.end);
    if (text[i] === "`") {
      const end = unescaped(text, i + 1, "`");
      const inner = text.slice(i + 1, end).replace(/\\([\\`$])/g, "$1");
      take(shellSegments(inner, spend, notes));
      note("group", inner, end + 1);
      i = end + 1;
      return "";
    }
    if (text.startsWith("$((", i) && arithmetic(i + 1)) return "";
    if (text.startsWith("$(", i)) {
      i += 2;
      commands(true);
      note("group", text.slice(start + 2, i - 1), i);
      return "";
    }
    if (!text.startsWith("${", i)) return undefined;
    for (i += 2; i < text.length && text[i] !== "}"; ) {
      if (text[i] === "\\") i += 2;
      else if (text[i] === '"') double();
      else if (text.startsWith("$'", i) && !quoted) i = unescaped(text, i + 2, "'") + 1;
      else if (text[i] === "'" && !quoted) i = text.indexOf("'", i + 1) + 1 || text.length;
      else if (expansion(quoted) === undefined) i += 1;
    }
    i += 1;
    return text.slice(start, i);
  };

  /** Reads the double-quoted string that opens at i. */
  const double = (): string => {
    const start = i;
    let out = "";
    for (i += 1; i < text.length; ) {
      if (text[i] === '"') {
        i += 1;
        return out;
      }
      if (text[i] === "\\" && /["\\$`\n]/.test(text[i + 1] ?? "")) {
        out += text[i + 1] === "\n" ? "" : text[i + 1];
        i += 2;
        continue;
      }
      out += expansion(true) ?? text[i++];
    }
    unclosed.push(start + 1);
    return out;
  };

  /** Takes the bodies of the heredocs opened on the line that ends at i. */
  const bodies = () => {
    i += 1;
    for (const doc of open) {
      const { body, end, closed } = heredocBody(text, i, doc);
      if (!closed) unclosed.push(i);
      doc.take(body);
      if (doc.plain) take(segments(body, true, spend, [], notes)), spans.push({ start: i, end, kind: "body", inner: "", quoted: "" });
      i = end;
    }
    open = [];
  };

  /** Reads commands up to the end of the text, or as a substitution up to its closing bracket. */
  function commands(nested: boolean): void {
    const line = pipes(result, notes, spend);
    let seg: Segment = { words: [], redirects: [] };
    let [begin, cur, has] = [i, "", false];
    let [toRedirect, toBody] = [false, false];
    let cases = 0;
    const add = (part: string): void => ((cur += part), void (has = true));
    const endWord = () => {
      const made = has ? braced(cur, spend) : [];
      if (toBody && has) line.body(seg, made.join(" "));
      if (has) (toRedirect ? seg.redirects : seg.words).push(...made), (toRedirect = toBody = false);
      [cur, has] = ["", false];
    };
    /** Before a redirect: a file descriptor number is no word. */
    const endNumber = () => (/^\d+$/.test(cur) && ([cur, has] = ["", false]), endWord());
    const endSegment = () => {
      endWord();
      // The bracket after a pattern of case closes nothing.
      if (seg.words.find((word) => !BEFORE_COMMAND.has(word)) === "case") cases += 1;
      if (seg.words[0] === "esac") cases -= 1;
      if (seg.words.length || seg.redirects.length) line.push(seg, begin);
      seg = { words: [], redirects: [] };
      begin = i + 1;
      toRedirect = toBody = false;
    };
    while (i < text.length) {
      const c = text[i];
      if (c === "'") {
        const end = (text.indexOf("'", i + 1) + 1 || text.length + 1) - 1;
        if (end === text.length) unclosed.push(i + 1);
        add(text.slice(i + 1, end));
        i = end + 1;
      } else if (c === '"' || text.startsWith('$"', i)) {
        if (c === "$") i += 1;
        add(double());
      } else if (text.startsWith("$'", i)) {
        const end = unescaped(text, i + 2, "'");
        if (end >= text.length) unclosed.push(i + 2);
        add(ansiText(text.slice(i + 2, end)));
        i = end + 1;
      } else if (c === "$" || c === "`") add(expansion(false) ?? text[i++]);
      else if (c === "\\") {
        if (text[(i += 2) - 1] !== "\n") add(text[i - 1] ?? "");
      } else if (c === " " || c === "\t") endWord(), (i += 1);
      else if (c === "#" && !has) i = (text.indexOf("\n", i) + 1 || text.length + 1) - 1;
      else if ("<>=".includes(c) && text[i + 1] === "(" && !(c === "=" && has)) {
        // <(...) and its like: a file for the command, with commands of its own.
        const start = result.length;
        i += 2;
        commands(true);
        const inner = result.slice(start);
        c === ">" ? inner.forEach((one) => line.feed(one, [seg])) : line.feed(seg, inner);
        add("/dev/fd/63");
      } else if (c === ">" || (c === "&" && text[i + 1] === ">")) {
        endNumber();
        ({ end: i, file: toRedirect } = redirectAt(text, i));
      } else if (c === "<") {
        endNumber();
        const doc = heredocAt(text, i);
        if (doc) {
          const [own, at] = [seg, seg.words.push("") - 1];
          open.push({ ...doc, take: (body) => (line.body(own, body), (own.words[at] = heredocWord(body.replace(/'/g, "")))) });
          i = doc.end;
          // An input redirect or here-string: the next word is read, not written.
        } else [toBody, i] = [text.startsWith("<<<", i), i + (/^(?:<&[\d-]+|<+)/.exec(text.slice(i, i + 20))?.[0].length ?? 1)];
      } else if (text.startsWith("((", i) && !has && !seg.words.length && arithmetic(i)) continue;
      else if ("\n;&|()".includes(c)) {
        endSegment();
        if (c === "\n" && open.length) {
          bodies();
          continue;
        }
        i += 1;
        if (c === "|" && text[i] !== "|" && text[i - 2] !== "|") line.pipe();
        if (c === "(") line.open();
        if (c === ")" && !line.close() && nested && cases <= 0) return;
      } else {
        add(BRACES[c] ?? c);
        i += 1;
      }
    }
    endSegment();
  }

  if (!expanded) commands(false);
  while (i < text.length) {
    if (text[i] === "\\") i += 2;
    else if (expansion(true) === undefined) i += 1;
  }
  for (const start of unclosed) take(shellSegments(text.slice(start), spend, notes));
  return result;
}
