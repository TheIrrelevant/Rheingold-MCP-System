/*
 * ---metadata---
 * type: app-source
 * @description: Which of the files a rule guards the globs and the find calls of one shell line meet (GFU-09), asked from every folder the line goes to. For rules that otherwise know their file by its name. Pure over Paths; the rule hands in the files as they are now.
 * @layer: shared
 * @depends: kernel/ports.ts, kernel/git-command.ts, kernel/shell-command.ts, kernel/shell-globs.ts, kernel/shell-launch.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the shells of kernel/shell-launch.ts (GFU-10)
 */
import { gitCall } from "./git-command.ts";
import type { Paths } from "./ports.ts";
import { baseName, commandIndex } from "./shell-command.ts";
import { fits, GLOB, reach } from "./shell-globs.ts";
import { launch } from "./shell-launch.ts";

/** Where a line runs, and the guarded files as full paths, asked for only when a glob needs them. */
export interface ShellPlace {
  paths: Pick<Paths, "home" | "resolve">;
  folders: readonly string[];
  files: () => readonly string[];
}
export interface Globs {
  /** The word, of the command with these words, is a glob that takes a guarded file. */
  takes: (words: readonly string[], word: string) => boolean;
  /** A find that writes meets a guarded file. */
  finds: (words: readonly string[], args: readonly string[]) => boolean;
  /** The same place for code this line hands to a shell. */
  inner: ShellPlace;
}
const MOST_FOLDERS = 256;
/** The word is a name in the folder the line is in: *.md, ./spawn*. */
const NEAR = /^(?:\.\/)*[^/~$]*$/;
const MOVES = /^(?:cd|chdir|pushd|popd|-C)$/;

/** True for a line that is one chain of && with no other way through it: there a command runs only when every cd before it did. */
function isChain(command: string): boolean {
  const text = command.trim().replace(/^\(([^()]*)\)$/, "$1").replaceAll("&&", "\u0000");
  return !/[;\n&{`]|\|\||(?<!\$)\(|\beval\b/.test(text) && !text.split("\u0000").some((one) => /\b(?:cd|chdir|pushd|popd)\b[^]*\|/.test(one));
}

/** The globs of one line of `command`. A word with a way in it is asked from every folder the line may go to; a bare name too, but in a chain of && only from the folder the cd before it leads to. A folder nobody can read here is left out. Throws a RangeError when that is too much, see inTime. */
export function globsOf(command: string, line: ReadonlyArray<{ words: readonly string[] }>, { paths, folders: start, files }: ShellPlace, spend: (signs: number) => void): Globs {
  const full = (folder: string, word: string) => paths.resolve(folder, word.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, paths.home).replace(/^(?:~[-+]|\$(?:OLD)?PWD|\$\{(?:OLD)?PWD\})(?=\/|$)/, folder));
  const all = new Set(start);
  const chain = isChain(command);
  let here: readonly string[] | undefined = chain ? start : undefined;
  /** For a command of a chain: the folder it runs in; undefined for any of them. */
  const at = new Map<readonly string[], readonly string[] | undefined>();
  /** Where -C sends one command; the line itself stays. */
  const beside = new Set<string>();
  let lost = false;
  for (const { words } of line) {
    // What eval runs, runs here.
    const read = words.includes("eval") ? words.flatMap((word) => word.split(/\s+/)) : words;
    for (let i = 0; i < read.length && !lost; i += 1) {
      const to = MOVES.test(read[i]) ? read.slice(i + 1, i + 4).find((next) => !/^-./.test(next)) ?? "~" : "";
      if (to === "" || to === "-") continue;
      if (read[i] === "-C") {
        beside.add(to);
        continue;
      }
      for (const folder of [...all].map((one) => full(one, to))) if (!/[$`]/.test(folder)) all.add(folder);
      lost = all.size > MOST_FOLDERS;
    }
    const first = commandIndex([...words]);
    const [name, ...args] = first < 0 ? [""] : words.slice(first);
    at.set(words, args.includes("-C") ? undefined : here);
    if (lost || /^(?:chdir|pushd|popd)$/.test(name)) here = undefined;
    // One folder with a plain name; a value that is not known leads nowhere, unless it is one of the line's own.
    if (name !== "cd" || here === undefined) continue;
    const [to = "~", more] = args;
    here = more !== undefined || /^[-+]|^~[-+]|PWD/.test(to) ? undefined : to === "" ? [] : here.map((folder) => full(folder, to)).filter((folder) => !/[$`]/.test(folder));
  }
  const moved = [...all];
  for (const to of beside) if (!(lost ||= all.size > MOST_FOLDERS * 4)) for (const folder of moved) all.add(full(folder, to));
  let known: readonly string[] | undefined;
  const reached = (words: readonly string[], word: string, near: boolean, how: (spot: string, file: string) => boolean) => {
    if (lost) throw new RangeError("too much to follow");
    const folders = (near ? at.get(words) : undefined) ?? [...all];
    if (!folders.length) return false;
    known ??= files();
    spend(folders.length * known.length);
    return known.some((file) => folders.some((folder) => how(full(folder, word), file)));
  };
  return {
    inner: { paths, folders: [...all], files },
    // Not what lies deeper than the file: the last sign can stand for no part of it. Two stars at the end are one.
    takes: (words, word) => GLOB.test(word) && reached(words, word.replace(/\*+$/, "*"), NEAR.test(word), (spot, file) => reach(spot, file) === "inside" && reach(spot, `${file}/\u0000`) === "above"),
    finds: (words, args) => {
      const first = args.findIndex((arg) => /^[-(!]/.test(arg) && !/^-[EHLPXdfsx]+$/.test(arg));
      const roots = args.slice(0, first < 0 ? args.length : first).filter((arg) => !arg.startsWith("-"));
      const tests = first < 0 ? [] : args.slice(first);
      return (roots.length ? roots : ["."]).some((root) => reached(words, root, /^[./]*$/.test(root) && !root.startsWith("/"), (spot, file) => reach(spot, file) !== undefined && meets(tests, baseName(file).toLowerCase())));
    }
  };
}

/** True when find may run a writing action on a plain file of this name. What it cannot tell counts as either. */
function meets(tests: readonly string[], file: string): boolean {
  let hit = false;
  let i = 0;
  const either = (): boolean | undefined => {
    let value = every();
    while (/^-(?:o|or)$/.test(tests[i] ?? "")) {
      i += 1;
      const next = every(value === true);
      value = value === true || next === true ? true : value === false ? next : next === false ? value : undefined;
    }
    return value;
  };
  /** `skip`: the other side of an "or" holds already, so this one is not run. */
  const every = (skip = false): boolean | undefined => {
    let value: boolean | undefined = skip ? false : true;
    while (i < tests.length && !/^(?:-o|-or|\))$/.test(tests[i])) {
      const next = one(value !== false);
      value = value === false || next === false ? false : value === true ? next : undefined;
    }
    return value;
  };
  const one = (runs: boolean): boolean | undefined => {
    const word = tests[i++];
    if (word === "!" || word === "-not") {
      const value = one(runs);
      return value === undefined ? undefined : !value;
    }
    if (word === "(") {
      const before = hit;
      const value = either();
      if (!runs) hit = before;
      i += 1;
      return value;
    }
    if (/^-i?name$/.test(word)) return fits((tests[i++] ?? "").toLowerCase(), file);
    if (word === "-type") return (tests[i++] ?? "f").includes("f");
    if (/^-(?:exec|ok)/.test(word)) while (i < tests.length && !/^[;+]$/.test(tests[i])) i += 1;
    if (/^-(?:delete|rm|exec|ok|f(?:print|ls))/.test(word)) hit ||= runs;
    return /^-(?:a|and|print0?|prune)$/.test(word) ? true : undefined;
  };
  // A bracket nobody opened ends nothing.
  for (; i < tests.length; i += 1) either();
  return hit;
}

/** The words of a command whose globs may be written: not those of a git command that reads, of tar c only its archive, of cp only where it copies to, unless that word may stand for nothing. */
export function globWords(name: string, args: readonly string[]): readonly string[] {
  if (name === "expr") return [];
  if (name === "tar" && /^-?[a-z]*c/.test(args[0] ?? "")) return args.filter((_arg, i) => /^-?[a-zA-Z]*f$/.test(args[i - 1] ?? ""));
  if (name === "git") return GIT_READS.test(gitCall(args).name) && !args.some((arg) => /^(?:--output|--open|-[a-zA-Z]*O)/.test(arg)) ? [] : args;
  if (name !== "cp" || args.some((arg) => /^-[a-zA-Z]*t|^--t/.test(arg))) return args;
  const last = args.filter((arg) => !arg.startsWith("-")).at(-1) ?? "";
  return last === "" || /[$`*?[]/.test(last) ? args : [last];
}
const GIT_READS = /^(?:add|blame|branch|commit|diff|grep|log|ls-files|show|status)$/;

/** The code a command hands to a shell or eval, or undefined. */
export function codeOf(name: string, args: readonly string[]): string | undefined {
  if (name === "eval") return args.join(" ");
  const how = launch(name, args);
  return how?.shell ? how.code : undefined;
}
