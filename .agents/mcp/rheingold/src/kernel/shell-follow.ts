/*
 * ---metadata---
 * type: app-source
 * @description: Follows a path a command line names one step earlier (GFU-08): the line as it is, and rewritten with the values of its own variables and the names its substitutions print put in where they stand. A guard judges every text; what one of them refuses is refused. Also takes `time` with its output file off a command. Pure.
 * @layer: shared
 * @depends: kernel/shell-command.ts, kernel/shell-signs.ts, kernel/shell-words.ts, kernel/shell-globs.ts, kernel/shell-pipes.ts, kernel/shell-handed.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: what a command is handed (GFU-10)
 */
import { baseName, commandIndex } from "./shell-command.ts";
import { budget, everywhere, filled, namesOf, quote, REFERENCE, RUNS_TEXT, type Span } from "./shell-signs.ts";
import { plainForms } from "./shell-globs.ts";
import { withHanded } from "./shell-handed.ts";
import type { Segment } from "./shell-pipes.ts";
import { segments, shellSegments } from "./shell-words.ts";

type Values = ReadonlyMap<string, readonly string[]>;
/** What is put in: one value for every variable; whether one with spaces is split as bash does; whether a substitution stays before the names it prints, for what else it runs. `spend` takes work off the budget of the line; `spaced`: something with spaces was put in. */
interface World {
  value: ReadonlyMap<string, string>;
  split: boolean;
  keep: boolean;
  spend: (signs: number) => void;
  spaced?: boolean;
}

/** So many combinations of values are tried; of more, every value once. */
const COMBINATIONS = 64;
const MOST_VALUES = 256;
const MOST_TIMES = 100;
/** What a guard says to a line that is more than that. */
export const TOO_MUCH = "a line with too many values or substitutions to follow; write it as smaller commands";
/** Stands between a substitution that stays and the names it prints. */
const PRINTS = "\u0004";
/** A sign of the shell and what belongs to it, split over two lines by a backslash. */
const SPLIT = /[$<](?:\\\n|[\w{(<])+/g;
/** Words of the shell that may stand before a command. */
const KEYWORDS = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{"]);
const ASSIGNS = new Set(["export", "local", "declare", "readonly", "typeset"]);
const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/;

/** The words of a segment from its command on. */
function commandOf(words: readonly string[]): string[] {
  const rest = words.slice(words.findIndex((word) => !KEYWORDS.has(word)));
  const at = commandIndex(rest);
  return at < 0 ? [] : rest.slice(at);
}

/** The outermost spans of a text, in order. */
function spansOf(text: string, expanded: boolean, spend: World["spend"]): Span[] {
  const spans: Span[] = [];
  segments(text, expanded, spend, spans);
  let end = 0;
  return spans.sort((a, b) => a.start - b.start || b.end - a.end).filter((span) => span.start >= end && ((end = span.end), true));
}

/** The text with everything the world knows put in. `expanded`: the body of a heredoc or an arithmetic expression. */
function rewritten(text: string, world: World, expanded = false): string {
  let out = "";
  let at = 0;
  for (const span of spansOf(text, expanded, world.spend)) {
    out += text.slice(at, span.start) + putIn(text.slice(span.start, span.end), span, world);
    at = span.end;
  }
  return out + text.slice(at);
}

function putIn(typed: string, { kind, inner, quoted }: Span, world: World): string {
  if (kind === "body") return rewritten(typed, world, true);
  const known = kind === "name" ? world.value.get(inner) : undefined;
  if (kind === "name" && known === undefined) return typed;
  // The names are those of the outer command alone, so what stands in it is put in without its own commands.
  const names = known !== undefined ? [known] : shellSegments(rewritten(inner, { ...world, keep: false }), world.spend).flatMap(({ words }) => namesOf(commandOf(words)) ?? []);
  // The line break ends a comment.
  const group = kind === "group" && (world.keep || !names.length) ? `$(${rewritten(inner, world)}\n)${names.length ? PRINTS : ""}` : "";
  if (!names.length) return group;
  const whole = names.join(" ");
  // Before it is taken apart: a value can be far longer than the line.
  world.spend(whole.length);
  if (/\s/.test(whole)) world.spaced = true;
  if (quoted === "") return group + (world.split ? (known === undefined ? names : known.split(/\s+/).filter(Boolean)) : [whole]).map(quote).join(" ");
  return group + whole.replace(quoted === '"' ? /[\\"$`]/g : /[\\$`]/g, "\\$&");
}

/** Without the marks; a substitution the reader of the gate engine has set apart goes with its mark, its names stand after it. */
const unmarked = (word: string): string => word.replace(/(?:\$\u0001\d+\u0001)?\u0004/g, "");
/** A segment of a rewritten text as a guard judges it: without marks, `time` taken off. */
export const judged = ({ words, redirects }: Segment): Segment => timed({ words: words.map(unmarked), redirects: redirects.map(unmarked) });

/** What the variables are given on this line, in its order. */
function assignments(segments: readonly Segment[]): Array<[name: string, values: string[], loop?: boolean]> {
  const out: Array<[string, string[], boolean?]> = [];
  for (const { words } of segments) {
    const [name, ...args] = commandOf(words);
    const before = name === undefined ? words : words.slice(0, words.length - args.length - 1);
    for (const word of ASSIGNS.has(name) ? [...before, ...args] : before) {
      const [, variable, value] = ASSIGNMENT.exec(word) ?? [];
      if (variable !== undefined) out.push([variable, [value]]);
    }
    if (name === "for" || name === "select") for (const variable of args.slice(0, Math.max(0, args.indexOf("in")))) out.push([variable, args.slice(args.indexOf("in") + 1), true]);
  }
  return out;
}

/** Every value the variables get: as the line runs from its beginning to its end, then whatever the order; only the first way adds to a value of its own. */
function assigned(texts: readonly string[], spend: World["spend"]): Values {
  const all = new Map<string, string[]>();
  const give = (name: string, values: readonly string[]) => void all.set(name, [...new Set([...(all.get(name) ?? []), ...values])].slice(0, MOST_VALUES));
  const size = () => [...all.values()].reduce((sum, some) => sum + some.length, 0);
  for (const text of texts) {
    const given = assignments(shellSegments(text, spend).map(judged));
    const now = new Map<string, string[]>();
    for (const [name, values, loop] of given) {
      now.set(name, values.flatMap((value) => filled(value, now, MOST_VALUES, spend)).flatMap((value) => (loop && /\s/.test(value) ? [value, ...value.split(/\s+/)] : [value])).slice(0, MOST_VALUES));
      give(name, now.get(name) as string[]);
    }
    const open = given.map(([name, values]) => [name, values.filter((value) => REFERENCE.test(value))] as const).filter(([, values]) => values.length);
    for (let i = 0, before = -1; i < open.length && before !== size(); i += 1) {
      before = size();
      for (const [name, values] of open) give(name, values.flatMap((value) => filled(value, { get: (other) => (other === name ? undefined : all.get(other)) }, MOST_VALUES, spend)));
    }
  }
  return all;
}

/** The worlds in which the variables this text names have their values: all combinations, or every value once when they are too many. */
function worlds(text: string, values: Values): Array<ReadonlyMap<string, string>> {
  const names = new Set(Array.from(text.matchAll(/\$\{?(\w+)/g), ([, name]) => name));
  const used = [...values].filter(([name]) => names.has(name));
  const all = used.reduce((count, [, some]) => count * some.length, 1);
  return Array.from({ length: all <= COMBINATIONS ? all : Math.min(MOST_VALUES, Math.max(...used.map(([, some]) => some.length))) }, (_, n) => {
    let left = n;
    return new Map(used.map(([name, some]) => {
      const value = some[left % some.length];
      if (all <= COMBINATIONS) left = Math.floor(left / some.length);
      return [name, value];
    }));
  });
}

/** Every text of a line: as it is first, then with the forms of zsh written out, then with its values and printed names in place. Throws a RangeError when that is more than can be read in time, see inTime. */
export const followed = (command: string, spend = budget()): string[] =>
  withHanded([...new Set([command, command.replace(SPLIT, (sign) => sign.replaceAll("\\\n", ""))].flatMap((text) => [text, plainForms(text)]))].flatMap((text) => textsOf(text, spend)), spend);

/** What `read` gives; undefined when the budget ends, or the stack, as with substitutions very deep in each other: a rule that throws would be skipped. */
export function inTime<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function textsOf(text: string, spend: World["spend"]): string[] {
  if (!/[$`]/.test(text)) return [text];
  /** The text in every world: with its substitutions, and where they print names also without. */
  const made = (known: Values) => worlds(text, known).map((value) => {
    const world: World = { value, split: false, keep: true, spend };
    const whole = rewritten(text, world);
    const kept = world.spaced ? [whole, rewritten(text, { ...world, split: true })] : [whole];
    const bare = kept.flatMap((one, i) => (one.includes(PRINTS) ? [rewritten(text, { ...world, split: i > 0, keep: false })] : []));
    return { kept, all: [...kept, ...bare, ...(RUNS_TEXT.test(text) ? [everywhere(text, value, spend)] : [])] };
  });
  const collect = (known: Values) => assigned(made(known).flatMap(({ kept }) => kept), spend);
  const known = new Map(collect(new Map()));
  // A substitution whose command is a variable prints its names only now: F=$($P a).
  if (/\$\(|`/.test(text) && [...known.values()].some((values) => values.includes(""))) for (const [name, values] of collect(known)) if (known.get(name)?.includes("")) known.set(name, values);
  return [...new Set([text, ...made(known).flatMap(({ all }) => all)])];
}

/** A segment without `time` and its flags; the file it writes its times to is a target like that of a redirect. */
function timed({ words, redirects }: Segment): Segment {
  const rest: string[] = [];
  const files: string[] = [];
  let found = false;
  let times = 0;
  for (let i = 0; i < words.length; i += 1) {
    // Behind the command time is a word like any other.
    if (found || baseName(words[i]) !== "time" || (found = commandOf([...rest, "x"])[0] !== "x")) {
      rest.push(words[i]);
      continue;
    }
    // Each one reads the words before it again.
    if ((times += 1) > MOST_TIMES) throw new RangeError("too much to follow");
    while (words[i + 1]?.startsWith("-")) {
      const flag = words[(i += 1)];
      // -o and -f take a value, joined or as the next word: -ao FILE, --output=FILE.
      const [, name, value] = (flag.startsWith("--") ? /^--([of])[a-z]*(?:=([\s\S]*))?$/ : /^-[^of]*([of])([\s\S]+)?$/).exec(flag) ?? [];
      const given = name === undefined ? undefined : value ?? words[(i += 1)];
      if (name === "o" && given !== undefined) files.push(given);
    }
  }
  return { words: rest, redirects: [...redirects, ...files] };
}

/** The segments of every text of a line; undefined when it cannot be followed. */
export const followedSegments = (command: string, spend = budget()): Segment[][] | undefined => inTime(() => followed(command, spend).map((text) => shellSegments(text, spend).map(judged)));
