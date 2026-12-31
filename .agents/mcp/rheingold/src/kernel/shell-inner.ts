/*
 * ---metadata---
 * type: app-source
 * @description: Every single command a shell line runs, as a plain line of its own, for a rule with a reader of its own (GFU-11): also the code a shell or eval is given, what is piped into one or stands behind a launcher, with the values of the line in place. Pure.
 * @layer: shared
 * @depends: kernel/shell-follow.ts, kernel/shell-place.ts, kernel/shell-command.ts, kernel/shell-pipes.ts, kernel/shell-signs.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GFU-11)
 */
import { baseName, commandIndex } from "./shell-command.ts";
import { followedSegments } from "./shell-follow.ts";
import { BEFORE_COMMAND } from "./shell-pipes.ts";
import { codeOf } from "./shell-place.ts";
import { budget, quote } from "./shell-signs.ts";

/** Quoted only where it must be: such a rule takes what is in quotes for data. */
const bare = (word: string): string => (/^[\w@%+=:,./~-]+$/.test(word) ? word : quote(word));

/** The code a command is given, whole: by a shell or eval, by trap, by the -exec of a find. */
function codesOf(name: string, args: readonly string[]): string[] {
  if (name === "trap") return args.slice(0, 1);
  if (name !== "find") return [codeOf(name, args) ?? ""];
  return args.flatMap((arg, i) => {
    if (!/^-(?:exec|ok)/.test(arg)) return [];
    const end = args.findIndex((word, j) => j > i && (word === ";" || word === "+"));
    return [args.slice(i + 1, end < 0 ? args.length : end).map(bare).join(" ")];
  });
}

/** The line as typed first. Of a line that is too much to follow, what was read by then. */
export function innerCommands(command: string): string[] {
  const spend = budget();
  const read = new Set([command]);
  const all = new Set([command]);
  for (const text of read) {
    for (const { words } of (followedSegments(text, spend) ?? []).flat()) {
      const rest = words.slice(words.findIndex((word) => !BEFORE_COMMAND.has(word)));
      const at = commandIndex(rest);
      if (at < 0) continue;
      const [name, ...args] = rest.slice(at).filter((word) => !word.startsWith("<heredoc:"));
      all.add([name ?? "", ...args].map(bare).join(" "));
      // Whole too: what stands on both sides of a pipe belongs together.
      for (const code of codesOf(baseName(name ?? ""), args).filter(Boolean)) read.add(code), all.add(code);
    }
  }
  return [...all];
}
