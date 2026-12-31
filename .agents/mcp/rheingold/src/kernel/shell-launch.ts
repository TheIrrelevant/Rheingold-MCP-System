/*
 * ---metadata---
 * type: app-source
 * @description: Shells and interpreters by their names, and how one is started: with code of its own, with code from its input, or with a script (GAT-05b, GFU-10). Pure tables and argument parsing.
 * @layer: shared
 * @depends: kernel/git-command.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GFU-10); launch moved here from features/gates/logic/shell-flags.ts, with more names, joined code and /dev/stdin
 */
import { shellCode } from "./git-command.ts";

/** In any letter case, as the disk of the Mac takes them. */
const SHELL = /^(?:ba|z|da|k|a|c|tc|fi|ya|rba)?sh$/i;
const PYTHON = /^(?:i|b)?(?:python|pypy)[\d.]*[tw]?[\d.]*$/i;
const INTERPRETER = /^(?:node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|osascript)[\d.]*$/i;
export const isPython = (name: string): boolean => PYTHON.test(name);
export const isRunner = (name: string): boolean => SHELL.test(name) || PYTHON.test(name) || INTERPRETER.test(name);

/** Flags with a value of their own. */
const VALUED = new Set(["-r", "--require", "--import", "--loader", "-W", "-X", "-I", "--env-file"]);
/** Also at the end of joined flags: -euo pipefail. */
const SHELL_VALUED = /^(?:[-+][a-zA-Z]*[oO]|--rcfile|--init-file)$/;
/** The flag code follows, joined or as the next word. */
const codeFlag = (name: string): RegExp => {
  if (isPython(name)) return /^-[bBdEhiIOPqRsSuvVx]*c([\s\S]*)$/;
  if (/^(?:perl|ruby|osascript)/i.test(name)) return /^-[acdfhilnpsStTuUvwWxX0-9]*[eE]([\s\S]*)$/;
  return /^php/i.test(name) ? /^-r([\s\S]*)$/ : /^(?:-e|-p|-pe|--eval|--print)(?:=([\s\S]*))?$/;
};
/** Python modules that only read or test what they are given; every other one is taken as a script. */
const READING_MODULES = /^(?:pytest|unittest|doctest|mypy|pyright|flake8|pylint|pyflakes|ruff|timeit|pip|http\.server)$/;
/** Names of the input. */
const INPUT = /^(?:-|\/dev\/stdin|\/dev\/fd\/\d+|\/proc\/self\/fd\/\d+)$/;

export interface Launch {
  shell: boolean;
  /** Inline code; undefined when a script or module runs, or the code comes from the input. */
  code?: string;
  /** Code comes from the input: no script named, or "-". */
  input: boolean;
  /** What the script, module or code is given, as typed; empty when it only reads or tests. */
  given: string[];
}

/** How a shell or interpreter is started, or undefined for any other command. Its own flags end at the script; after it they are the script's. */
export function launch(name: string, args: readonly string[]): Launch | undefined {
  if (!isRunner(name)) return undefined;
  // "deno run -" and "bun run -" read their input as "deno -" does.
  const dash = /^(?:deno|bun)/i.test(name) && args[0] === "run" ? args.indexOf("-") : -1;
  // Before it only flags, each with a value at most.
  if (dash > 0 && args.slice(1, dash).every((arg, i, all) => arg.startsWith("-") || all[i - 1]?.startsWith("-"))) return { shell: false, input: true, given: args.slice(dash + 1) };
  const shell = SHELL.test(name);
  const code = shell ? shellCode(args) : /^deno/i.test(name) && args[0] === "eval" ? args.findIndex((arg, n) => n > 0 && !arg.startsWith("-")) : -1;
  if (code >= 0) return { shell, code: args[code] ?? "", input: false, given: args.slice(code + 1) };
  const valued = (flag: string) => (shell ? SHELL_VALUED.test(flag) : VALUED.has(flag));
  let reads = !shell && args[0] === "test";
  let i = 0;
  for (; i < args.length && /^[-+]./.test(args[i]); i += 1) {
    const found = shell ? null : codeFlag(name).exec(args[i]);
    if (found) return { shell, code: found[1] || (args[i + 1] ?? ""), input: false, given: args.slice(i + (found[1] ? 1 : 2)) };
    if (isPython(name) && args[i] === "-m") {
      const rest = args.slice(i + 2);
      // json.tool reads its first file and writes its second.
      const given = READING_MODULES.test(args[i + 1] ?? "") ? [] : args[i + 1] === "json.tool" ? rest.filter((arg) => !arg.startsWith("-")).slice(1) : rest;
      return { shell, input: false, given };
    }
    if (valued(args[i])) i += 1;
    else reads ||= !shell && /^(?:--test|--check|-c)$/.test(args[i]);
  }
  const input = args[i] === undefined || INPUT.test(args[i]) || (shell && args.slice(0, i).includes("-s"));
  return { shell, input, given: reads ? [] : args.slice(i + 1) };
}
