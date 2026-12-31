/*
 * ---metadata---
 * type: app-source
 * @description: The git calls of a command line (GFU-06): each with its name, what follows it, where it runs and the config given with it, also behind the words of a shell, in `sh -c` and in `eval`; which of them skip the git hooks, which commit or push. A script, an alias or a variable as the command word is not followed. Pure.
 * @layer: shared
 * @depends: kernel/shell-words.ts, kernel/shell-command.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: git am -n (GFU-09)
 */
import { baseName, commandIndex } from "./shell-command.ts";
import { shellSegments } from "./shell-words.ts";

export interface GitCall {
  name: string;
  rest: string[];
  at: { folders: string[]; gitDir?: string; workTree?: string };
  /** The values of -c. */
  config: string[];
}

/** A git command taken apart: its name, what follows, where it runs (-C in order, --git-dir, --work-tree) and its -c values. */
export function gitCall(args: readonly string[]): GitCall {
  const at: GitCall["at"] = { folders: [] };
  const config: string[] = [];
  let i = 0;
  for (; i < args.length && args[i].startsWith("-"); i += 1) {
    const [flag, joined] = /^(--[a-z-]+)=(.*)$/s.exec(args[i])?.slice(1) ?? [args[i]];
    const value = joined ?? (/^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env|--attr-source|--super-prefix)$/.test(flag) ? args[(i += 1)] ?? "" : "");
    if (flag === "-C") at.folders.push(value);
    if (flag === "-c") config.push(value);
    if (flag === "--git-dir") at.gitDir = value;
    if (flag === "--work-tree") at.workTree = value;
  }
  return { name: args[i] ?? "", rest: args.slice(i + 1), at, config };
}

interface Valued {
  /** Short flags with a value, joined or in the next word. */
  short: string;
  /** Short flags whose value can only be joined. */
  joined: string;
  /** Long flags with a value. */
  long: readonly string[];
}
/** The commands that know --no-verify, with their flags that take a value: what stands there is no flag. */
const VERIFIED: ReadonlyMap<string, Valued> = new Map(Object.entries({
  commit: { short: "mFCct", joined: "Su", long: ["--message", "--file", "--author", "--date", "--template", "--reuse-message", "--reedit-message", "--fixup", "--squash", "--trailer", "--cleanup", "--pathspec-from-file"] },
  push: { short: "o", joined: "", long: ["--push-option", "--repo", "--receive-pack", "--exec"] },
  merge: { short: "mFsX", joined: "S", long: ["--message", "--file", "--strategy", "--strategy-option", "--into-name", "--cleanup"] },
  am: { short: "", joined: "SCp", long: ["--directory", "--exclude", "--include", "--patch-format"] }
}));

/** The flags of a git command up to `--`, a short one as its letter; `typed` is the word it stands in. */
function flagsOf({ name, rest }: Pick<GitCall, "name" | "rest">): Array<{ flag: string; typed: string }> {
  const { short, joined, long } = VERIFIED.get(name) ?? { short: "", joined: "", long: [] };
  const out: Array<{ flag: string; typed: string }> = [];
  for (let i = 0; i < rest.length && rest[i] !== "--"; i += 1) {
    const typed = rest[i];
    if (typed.startsWith("--")) {
      out.push({ flag: typed.replace(/=.*$/s, ""), typed });
      // git takes a long flag also shortened.
      if (!typed.includes("=") && long.some((flag) => flag.startsWith(typed))) i += 1;
    } else if (typed.startsWith("-")) {
      for (let at = 1; at < typed.length; at += 1) {
        out.push({ flag: typed[at], typed });
        if (short.includes(typed[at]) && at === typed.length - 1) i += 1;
        if (short.includes(typed[at]) || joined.includes(typed[at])) break;
      }
    }
  }
  return out;
}

/** Of --dry-run and --no-dry-run, and `short` when it means the same, the last one counts. Shortened, only the one that takes it back does: what is not understood is no dry run. */
const dry = (call: Pick<GitCall, "name" | "rest">, short?: string): boolean =>
  flagsOf(call).reduce((was, { flag }) => (flag === "--dry-run" || flag === short ? true : /^--no-d/.test(flag) && "--no-dry-run".startsWith(flag) ? false : was), false);

/** A push that sends nothing. */
export const dryPush = (rest: readonly string[]): boolean => dry({ name: "push", rest: [...rest] }, "n");

/** What a command may stand behind that commandIndex does not know: words of the shell, more wrappers with their flags, the time `timeout` is given. */
const BEFORE = /^(?:do|then|else|elif|if|while|until|!|\{|nice|caffeinate|noglob|nocorrect|-\S*|\d+(?:\.\d+)?[smhd]?)$/;
const SHELL = /^(?:ba|z|da|k)?sh$/;

/** Where the code stands that a shell is given with -c: the first word after its flags, wherever the c stands among them; -1 without one. */
export function shellCode(args: readonly string[]): number {
  let given = false;
  for (let i = 0; i < args.length; i += 1) {
    const ends = args[i] === "--" || args[i] === "-";
    if (ends || !/^[-+]./.test(args[i])) return given ? i + Number(ends) : -1;
    if (/^-[^-]*c/.test(args[i])) given = true;
    // -o NAME, -O NAME, also at the end of joined flags.
    if (/^[-+][a-zA-Z]*[oO]$|^--(?:rcfile|init-file)$/.test(args[i])) i += 1;
  }
  return -1;
}

/** Every git call of a command line. */
export function gitCalls(command: string, depth = 0): GitCall[] {
  return shellSegments(command).flatMap(({ words }) => {
    let at = commandIndex(words);
    while (at >= 0 && BEFORE.test(words[at] ?? "")) {
      const next = commandIndex(words.slice(at + 1));
      at = next < 0 ? -1 : at + 1 + next;
    }
    if (at < 0 || at >= words.length) return [];
    // sudo -u NAME, env -u NAME: the value of a flag.
    if (words[at - 1]?.startsWith("-") && baseName(words[at + 1] ?? "") === "git") at += 1;
    const [name, args] = [baseName(words[at]), words.slice(at + 1)];
    if (name === "git") return [gitCall(args)];
    if (depth > 3) return [];
    if (name === "eval") return gitCalls(args.join(" "), depth + 1);
    return SHELL.test(name) ? gitCalls(args[shellCode(args)] ?? "", depth + 1) : [];
  });
}

/** How a git call switches the hooks off, as typed; undefined when it does not. */
export function skipsHooks(call: GitCall): string | undefined {
  const path = call.config.find((value) => /^core\.hookspath(?:=|$)/i.test(value));
  if (path !== undefined) return `-c ${path}`;
  if (!VERIFIED.has(call.name)) return undefined;
  // -n only of commit and am: of push it is a dry run, of merge it leaves the statistics out.
  return flagsOf(call).find(({ flag }) => /^--no-veri(?:f|fy)?$/.test(flag) || (/^(?:commit|am)$/.test(call.name) && flag === "n"))?.typed;
}

const COMMITS = new Set(["commit", "push", "merge", "revert", "cherry-pick", "rebase", "am", "pull"]);

/** True for a git call that writes commits or sends them. */
export const commitsOrPushes = (call: GitCall): boolean =>
  COMMITS.has(call.name) && !(call.name === "push" ? dryPush(call.rest) : call.name === "commit" && dry(call));
