/*
 * ---metadata---
 * type: app-source
 * @description: What a command writes that stands on a list of reading commands (GFU-05): sort -o, the second file of uniq, sed and awk programs that write, find with an action, diff --output, the log of less, file -C. One table for every guard that lets such commands pass; what it cannot read counts as writing. Pure.
 * @layer: shared
 * @depends: kernel/shell-programs.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: find that runs a command which prints (GFU-02)
 */
import { awkWrites, OPEN, openTargets, pathsIn, sedWrites } from "./shell-programs.ts";

/** How a call can write files that are not named as its target: by its program, a command it runs, deleting, or in place. */
export type WriteKind = "program" | "exec" | "delete" | "in-place";

export interface ReadingCall {
  /** The files it writes, as typed. */
  files: string[];
  /** Not empty: it can write any file it names, and in the folder it runs in. */
  any: WriteKind[];
  /** What it names: its files, and for a program that writes all it is given and the paths in it; `$` stands for a name nobody can read here. */
  named: string[];
}

/** Both tokenizers put a mark for a heredoc body; it is no file. */
const isBody = (word: string): boolean => /^(?:<heredoc:|\u0002)/.test(word);

interface Flags {
  /** Every flag with its value: a short one as its letter, a long one with its dashes. */
  given: Array<{ flag: string; value: string }>;
  /** The other words, after `--` whatever they look like. */
  rest: string[];
  /** Where each of them stands. */
  at: number[];
  /** How many flags stand before the first other word: BSD programs read no flag after it, GNU programs do. */
  early: number;
  /** How many of the other words stand before `--`. */
  literal: number;
}

/** Takes the flags apart. `short` are the letters with a value, `long` the names with one, joined or in the next word. */
function flagsOf(args: readonly string[], short: string, long?: RegExp): Flags {
  const out: Flags = { given: [], rest: [], at: [], early: -1, literal: Infinity };
  const other = (at: number) => {
    if (out.early < 0) out.early = out.given.length;
    if (!isBody(args[at])) out.at.push(out.rest.push(args[at]) && at);
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = () => args[(i += 1)] ?? "";
    if (arg === "--") {
      out.literal = out.rest.length;
      for (i += 1; i < args.length; i += 1) other(i);
      break;
    } else if (arg.startsWith("--")) {
      const [flag, ...joined] = arg.split("=");
      out.given.push({ flag, value: joined.length ? joined.join("=") : long?.test(flag) ? next() : "" });
    } else if (arg.length > 1 && arg.startsWith("-")) {
      for (let at = 1; at < arg.length; at += 1) {
        const valued = short.includes(arg[at]);
        out.given.push({ flag: arg[at], value: valued ? arg.slice(at + 1) || next() : "" });
        if (valued) break;
      }
    } else other(i);
  }
  return out;
}

/** The values of the flags that are one of these letters or long names. */
const valuesOf = ({ given }: Flags, letters: string, long: RegExp): string[] =>
  given.filter(({ flag }) => (flag.startsWith("--") ? long.test(flag) : letters.includes(flag))).map(({ value }) => value);

/** A program that is one variable of the shell cannot be read. `$NF` is a program of awk. */
const isVariable = (program: string): boolean => /^\$\{?[A-Za-z_]\w+\}?$/.test(program) && program !== "$NF";

/** The flags before the first other word. */
const early = (flags: Flags): Flags => ({ ...flags, given: flags.early < 0 ? flags.given : flags.given.slice(0, flags.early) });

function sed(args: readonly string[]): ReadingCall {
  const flags = flagsOf(args, "efiI", /^--(?:e|fi)/);
  const scripts = valuesOf(flags, "e", /^--e/);
  const suffixes = valuesOf(flags, "iI", /^--i/);
  // GNU takes no next word as the suffix of -i: there it is the script, and the script is a file.
  const named = suffixes.some(Boolean) ? [...flags.rest] : [];
  const operands = [...flags.rest];
  if (!valuesOf(early(flags), "ef", /^--(?:e|fi)/).length) scripts.unshift(operands.shift() ?? "");
  const read = [scripts.join("\n"), ...scripts, ...suffixes.filter((word) => !/^[\w.~-]*$/.test(word))];
  const unread = valuesOf(flags, "f", /^--fi/).length > 0 || read.some(isVariable);
  const writes = unread || read.some(sedWrites);
  const any: WriteKind[] = [];
  if (writes) any.push("program");
  if (suffixes.length) any.push("in-place");
  return { files: [], any, named: [...named, ...operands, ...(writes ? read.flatMap(pathsIn) : []), ...(unread ? [OPEN] : [])] };
}

/** A word that is no program by its place, but would write as one: the versions of awk read unknown flags differently. */
const PROGRAM = /\b(?:printf?|system|getline)\b|@\s*(?:include|load)\b/;
/** A shell variable as a part of a path. */
const PATH_VARIABLE = /(?:^|\/)\$\{?[A-Za-z_]\w*\}?(?:\/|$)/;
/** Every word awk is given, as it can take any for the name of a file: also the value of a flag and of an assignment. A program with a `$` stays out, that is a field there. */
const givenTo = (args: readonly string[]): string[] => args
  .filter((arg) => !isBody(arg) && !(arg.includes("$") && PROGRAM.test(arg) && /[{(>|]/.test(arg) && !PATH_VARIABLE.test(arg)))
  .flatMap((arg) => [arg, arg.replace(/^-(?:-[\w-]+=|\w)/, ""), arg.replace(/^(?:-\w)?\w+=/, "")]);

function awk(args: readonly string[]): ReadingCall {
  const flags = flagsOf(args, "FvfieEl", /^--(?:fi|a|s|inc|e|loa)/);
  const words = [...args, ...flags.given.map(({ value }) => value)].filter((word) => PROGRAM.test(word) && !isBody(word));
  const programs = [flags.rest[0] ?? "", ...valuesOf(flags, "e", /^--s/), ...words];
  const unread = valuesOf(flags, "fEil", /^--(?:file|e|inc|loa)/).length > 0 || programs.some(isVariable);
  const writes = unread || programs.some(awkWrites);
  // gawk: the program, its variables or its profile into a file.
  const files = args.flatMap((arg) => /^(?:-[odp]|--(?:pretty|dump|prof)[a-z-]*=)(.+)$/.exec(arg)?.[1] ?? []);
  return { files, any: writes ? ["program"] : [], named: writes ? [...givenTo(args), ...programs.flatMap(pathsIn), ...(unread || programs.some(openTargets) ? [OPEN] : [])] : flags.rest.slice(1) };
}

/** Commands find may run: they print what they read, and none of their flags on macOS writes a file. By their bare names. */
const PRINTS = new Set(["wc", "stat", "grep", "egrep", "fgrep", "cat", "head", "tail", "ls", "md5", "shasum", "du", "basename", "dirname"]);

function find(args: readonly string[]): ReadingCall {
  const any = new Set<WriteKind>();
  for (const [i, arg] of args.entries()) {
    // -rm is the -delete of bfs, which is find in a shell of Claude Code.
    if (arg === "-delete" || arg === "-rm") any.add("delete");
    else if (/^-(?:exec|ok)/.test(arg) && !PRINTS.has(args[i + 1])) any.add("exec");
    else if (/^-f(?:print|ls)/.test(arg)) any.add("program");
  }
  return { files: [], any: [...any], named: args.filter((arg) => arg !== "" && !arg.startsWith("-") && !isBody(arg)) };
}

/** The second file. BSD reads no flag after the first one, so there also a word with a dash is a file. */
function uniq(args: readonly string[]): string[] {
  const { rest, at, literal } = flagsOf(args, "fsw", /^--(?:sk|ch|w)/);
  // +1 is a flag only before the first file, and not after --.
  const first = rest.findIndex((word, i) => i >= literal || !/^\+\d+$/.test(word));
  const given = first < 0 ? [] : rest.slice(first);
  const next = args[at[first] + 1];
  return given.length ? [...new Set([...given.slice(1, 2), ...(next !== undefined && !isBody(next) ? [next] : [])])] : [];
}

/** The files the other commands of the table write. A Map: a command may have the name of an Object method. */
const TARGETS: ReadonlyMap<string, (args: readonly string[]) => string[]> = new Map(Object.entries({
  uniq,
  sort: (args: readonly string[]) => valuesOf(flagsOf(args, "oktST", /^--o/), "o", /^--o/),
  diff: (args: readonly string[]) => valuesOf(flagsOf(args, "", /^--ou/), "", /^--ou/),
  less: (args: readonly string[]) => valuesOf(flagsOf(args, "oObhjkpPtTxyzD#", /^--log/i), "oO", /^--log/i),
  file: (args: readonly string[]) => (valuesOf(flagsOf(args, ""), "C", /^--com/).length ? ["."] : [])
}));

/** What a call of a command that otherwise reads writes; nothing for a command that is not in the table. */
export function readingCall(name: string, args: readonly string[]): ReadingCall {
  if (name === "sed") return sed(args);
  if (name === "awk") return awk(args);
  if (name === "find") return find(args);
  const targets = TARGETS.get(name === "more" ? "less" : name);
  return { files: targets ? targets(args).filter((file) => file !== "" && file !== "-") : [], any: [], named: [] };
}
