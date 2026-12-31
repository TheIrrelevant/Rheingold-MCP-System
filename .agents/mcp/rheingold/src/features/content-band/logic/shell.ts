/*
 * ---metadata---
 * type: app-source
 * @description: Content band, shell side: a command that names a monthly content file may only read it (what a reading command writes, kernel readingCall, counts); redirects into one are denied. Pure; the file name pattern comes in (kernel contentNamePattern of the layout).
 * @layer: business
 * @depends: kernel/shell-follow.ts, kernel/shell-command.ts, kernel/shell-reads.ts, kernel/shell-place.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: a glob, a find and code for a shell that take a content file (GFU-09)
 */
import { ALLOW, baseName, budget, codeOf, commandIndex, followedSegments, globsOf, globWords, inTime, readingCall, TOO_MUCH, type Segment, type ShellPlace, type Verdict } from "../../../kernel/index.ts";

/** Commands that only read what they are given. */
const READS = new Set([
  "cat", "head", "tail", "less", "more", "ls", "wc", "grep", "rg", "find", "stat", "file", "du", "diff",
  "md5", "shasum", "echo", "printf", "pwd", "cd", "test", "[", "true", "jq", "sort", "uniq", "cut", "tr",
  "basename", "dirname", "sed", "awk", "open"
]);

/** Shell keywords that wrap a command (`do cat x`): the real command is the word after them. */
const WRAP = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{"]);

/** The command of a segment, behind the words of the shell; undefined when it only gives values. */
function commandOf(words: readonly string[]): { name: string; args: string[] } | undefined {
  let at = commandIndex(words);
  while (at >= 0 && at < words.length && WRAP.has(words[at])) at += 1;
  return at < 0 || at >= words.length ? undefined : { name: baseName(words[at]), args: words.slice(at + 1) };
}

/** A line on which every command only reads: there the head of a loop may name a content file. */
const onlyReads = (line: readonly Segment[]): boolean =>
  line.every(({ words, redirects }) => {
    const { name, args } = commandOf(words) ?? { name: "true", args: [] };
    const made = readingCall(name, args);
    return redirects.every((to) => to === "/dev/null") && (READS.has(name) || /^(?:for|done|fi|end)$/.test(name)) && !made.files.length && !made.any.length;
  });

function deny(what: string): Verdict {
  return {
    allow: false,
    reason: `Content band: ${what}; write monthly content files with Edit or Write so the band check runs. Rules: MEMORY.md, Content band.`
  };
}

/** Shell check for monthly content files: reads pass, every write is denied. With a place also a glob that takes one of its files counts. */
export function checkBandCommand(contentName: RegExp, command: string, place?: ShellPlace, spend = budget()): Verdict {
  const lines = followedSegments(command, spend);
  return (lines && inTime(() => lines.map((line) => lineVerdict(contentName, command, line, place, spend)).find((verdict) => !verdict.allow) ?? ALLOW)) ?? deny(TOO_MUCH);
}

function lineVerdict(contentName: RegExp, command: string, line: readonly Segment[], place: ShellPlace | undefined, spend: ReturnType<typeof budget>): Verdict {
  const globs = place && globsOf(command, line, place, spend);
  for (const seg of line) {
    const hits = (word: string) => contentName.test(word) || globs?.takes(seg.words, word) === true;
    const target = seg.redirects.find(hits);
    if (target) {
      return deny(`a shell redirect writes to ${target}`);
    }
    const { name, args } = commandOf(seg.words) ?? { name: "", args: [] };
    const code = globs && codeOf(name, args);
    const inner = code === undefined ? ALLOW : checkBandCommand(contentName, code, globs?.inner, spend);
    if (!inner.allow) return inner;
    // What a loop does with a glob is judged where the loop hands it on.
    const loop = name === "for" || name === "select" || name === "find";
    const named = args.some((arg) => contentName.test(arg)) || (!loop && globWords(name, args).some(hits)) || (name === "find" && readingCall(name, args).any.length > 0 && globs?.finds(seg.words, args) === true);
    if (!named || (name === "for" && onlyReads(line))) continue;
    if (!READS.has(name)) {
      return deny(`"${name}" on a content file`);
    }
    const made = readingCall(name, args);
    const file = made.files.find(hits);
    if (file) return deny(`"${name}" writes to ${file}`);
    if (made.any.length) {
      return deny(made.any.includes("program") ? `"${name}" with a program or action that can write` : `"${name}" edits or deletes in place`);
    }
  }
  return ALLOW;
}
