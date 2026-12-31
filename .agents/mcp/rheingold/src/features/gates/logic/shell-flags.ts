/*
 * ---metadata---
 * type: app-source
 * @description: The flags the write rule has to understand (GAT-05b): which files sed and perl edit in place, which git forms change nothing, and which paths inline code writes. Pure tables and argument parsing.
 * @layer: business
 * @depends: kernel/shell-launch.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the command tables and fullPath from shell-writes.ts, apply --stat --apply writes (APH-01)
 */
import { isPython, type Paths } from "../../../kernel/index.ts";

/** Commands that write every file they are given. */
export const WRITE_ALL = new Set(["tee", "touch", "truncate", "mkdir"]);
/** The same after a first argument that is no file. */
export const WRITE_REST = new Set(["chmod", "chown"]);
export const REMOVE_ALL = new Set(["rm", "rmdir", "unlink", "trash", "shred", "srm"]);
/** Commands whose last argument, or the folder after -t, is written. */
export const COPY = new Set(["cp", "mv", "ln", "install", "rsync", "ditto"]);
/** Commands that only read what they are given; every other one may not name the records of the engine. */
export const READS = new Set([
  "cat", "head", "tail", "less", "more", "ls", "wc", "grep", "egrep", "rg", "find", "stat", "file", "du", "diff", "cmp", "md5", "shasum", "echo", "printf",
  "pwd", "cd", "pushd", "popd", "test", "[", "[[", "true", "jq", "sort", "uniq", "cut", "tr", "basename", "dirname", "realpath", "sed", "awk", "for", "case"
]);
/** Commands that print the text of a file with its head, so a redirect makes a copy; a filter such as grep does not. */
export const PRINTS = new Set(["cat", "head", "sed", "awk"]);
export const WRAP = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{", "("]);
/** The full path of a word in `folder`; undefined when the shell would still change it. Globs stay. */
export function fullPath(paths: Paths, folder: string | undefined, word: string): string | undefined {
  const known = word.replace(/^~(?=\/|$)/, paths.home).replace(/^\$\{?HOME\}?(?=\/|$)/, paths.home).replace(/^\$\{?PWD\}?(?=\/|$)/, folder ?? "$");
  if (known === "" || /[$`]/.test(known)) return undefined;
  if (paths.isAbsolute(known)) return paths.resolve(known);
  return folder === undefined ? undefined : paths.resolve(folder, known);
}

const GIT_WORK = new Set(["apply", "am", "checkout", "switch", "restore", "reset", "clean", "stash", "merge", "rebase", "pull", "cherry-pick", "revert", "rm", "mv"]);
/** Forms of those commands that change nothing; -n and the like mean something else in every one. */
const DRY = /^(?:-[a-z]*n[a-z]*|--dry-run)$/i;
const GIT_READS: Readonly<Record<string, RegExp>> = { stash: /^(?:list|show)$/, apply: /^--(?:check|stat|numstat|summary)$/, clean: DRY, rm: DRY, mv: DRY };
/** True when this git command changes the work tree. */
export const gitWrites = (name: string, rest: readonly string[]): boolean => GIT_WORK.has(name) && !(name === "restore" && rest.some((arg) => /^(?:--staged$|-(?!s)[a-zA-Z]*S)/.test(arg)) && !rest.some((arg) => /^(?:--worktree$|-(?!s)[a-zA-Z]*W)/.test(arg))) && (!rest.some((arg) => GIT_READS[name]?.test(arg)) || (name === "apply" && rest.some((arg) => /^--ap/.test(arg))));

const REWRITE = /^--(?:write|fix|apply|in-?place)$/;
const REWRITE_SHORT: ReadonlyArray<readonly [RegExp, string]> = [[/^(?:prettier|gofmt|shfmt)$/, "-w"], [/^(?:yq|clang-format)$/, "-i"]];
/** A formatter, linter or converter, also behind npx and the like, that is told to change the files it is given; without the flag it only reports. */
export const rewrites = (name: string, args: readonly string[]): boolean =>
  args.some((arg) => REWRITE.test(arg)) || REWRITE_SHORT.some(([tool, flag]) => args.includes(flag) && [name, ...args].some((word) => tool.test(word)));

/** The files sed or perl is told to edit in place, without its script. */
export function inPlace(name: string, args: readonly string[]): string[] {
  if (!args.some((arg) => (name === "sed" ? /^-[nErsuzla]*[iI]|^--i/ : /^-[a-zA-Z0-9]*i/).test(arg))) return [];
  const files: string[] = [];
  let script = false;
  for (let i = 0; i < args.length; i += 1) {
    const given = name === "sed" ? /^-[nErsuzla]*[ef](.*)$|^--(?:expression|file)(?:=(.*))?$/s.exec(args[i]) : /^-[a-zA-Z0-9]*e()$/.exec(args[i]);
    if (given) {
      script = true;
      // -e SCRIPT takes the next word, -eSCRIPT has it.
      if (!given[1] && !given[2]) i += 1;
    } else if (args[i] !== "" && !args[i].startsWith("-")) files.push(args[i]);
  }
  return script || name === "perl" ? files : files.slice(1);
}

/** A call in inline code that changes files; the output streams are none. */
const WRITE_CALL = new RegExp([
  String.raw`(?<!std(?:out|err)\.)\bwrite\w*\s*\(`,
  String.raw`\b(?:appendFile|unlink|rename|copyFile|cp|truncate)\w*\s*\(|\brm(?:Sync|tree|dir\w*)?\s*\(|\bcreateWriteStream\s*\(|\bshutil\.\w+\s*\(|\b(?:os|File)\.(?:remove|removedirs|replace|delete|(?:sym)?link)\s*\(|\.touch\s*\(`,
  String.raw`\bopen\([^)\n]*,\s*(?:mode\s*=\s*)?["']?(?:[wax][bt]?\+?|r[bt]?\+)["']?\s*[,)]`
].join("|"));
/** Paths as values in code: after a bracket, comma or equals sign with a slash or an extension; quoted also with spaces. */
const CODE_PATHS = [/(?:["'`(,=[]\s*)((?:[\w.@%+~*-]*\/)+[\w.@%+*-]*|[\w@%+-]+\.[a-z]{1,4})(?=\s*(?:["'`),;\]\n]|$))/g, /["'`]([^"'`\n]* [^"'`\n]*\/[^"'`\n]*\.\w{1,5})["'`]/g];
const PYTHON_PATHS = CODE_PATHS.map(({ source }) => new RegExp(source.replaceAll("`", ""), "g"));

/** The paths named in code that writes files; undefined for code without a write call. A backtick quotes nothing in Python, there it is Markdown in a text. */
export const codeWrites = (text: string, name = ""): string[] | undefined =>
  WRITE_CALL.test(text) ? (isPython(name) ? PYTHON_PATHS : CODE_PATHS).flatMap((path) => [...text.matchAll(path)].slice(0, 200).map((m) => m[1])) : undefined;
