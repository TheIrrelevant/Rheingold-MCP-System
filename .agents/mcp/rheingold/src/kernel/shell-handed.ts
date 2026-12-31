/*
 * ---metadata---
 * type: app-source
 * @description: What a shell line really runs when a command is handed its code or its names (GFU-10): text piped into a shell or an interpreter or given as <(...), names piped into xargs, a command behind a launcher such as nice or uv run. Each is written as the plain command it comes to, beside the line itself. Text that a command changes on its way, and files, are not followed. Pure.
 * @layer: shared
 * @depends: kernel/shell-command.ts, kernel/shell-launch.ts, kernel/shell-pipes.ts, kernel/shell-signs.ts, kernel/shell-words.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GFU-10)
 */
import { baseName, commandIndex } from "./shell-command.ts";
import { isPython, isRunner, launch } from "./shell-launch.ts";
import { BEFORE_COMMAND, type Notes, type Segment } from "./shell-pipes.ts";
import { ansiText, namesOf, quote } from "./shell-signs.ts";
import { shellSegments } from "./shell-words.ts";

type Spend = (signs: number) => void;
/** A line without one of these hands nothing on. */
const CARRIES = /(?:^|[^\w.-])(?:xargs|\.|source|[a-z]{0,3}sh|[bi]?py[\w.]*|(?:node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|osascript)[\d.]*|uvx?|npx|p?npm|bunx|g?nice|g?timeout|caffeinate|arch|g?stdbuf|setsid|ionice|noglob|nocorrect|env)(?=[\s'"<>;&|()`]|$)|\$\{?(?:SHELL|BASH|0)\b/i;
/** Launchers of any command, and what of theirs may stand before it: flags, numbers, times. */
const LAUNCHER = /^(?:g?nice|g?timeout|caffeinate|arch|g?stdbuf|setsid|ionice|noglob|nocorrect|env)$/;
const OF_LAUNCHER = /^(?:-.*|\d+(?:\.\d+)?[smhd]?|[A-Za-z_]\w*=[\s\S]*)$/;
/** These only name an interpreter. */
const NAMES_ONLY = new Set(["echo", "print", "printf", "cat", "grep", "egrep", "rg", "ls", "which", "type", "whereis", "man", "git", "brew", "find", "head", "tail", "wc", "sed", "awk", "for", "case", "select", "cd", "test", "[", "[["]);
/** Behind a launcher or xargs these only read, as they do without it. */
const PLAIN = /^(?:cat|ls|stat|du|wc|head|tail|grep|rg|echo|printf|sleep|true|date)$/;
const SPLITS = /^(?:-[iv0]*S|--split-string(?:=|$))([\s\S]*)$/;
const XARGS_VALUED = /^-(?:[nLPsIJERSda]|-(?:max-args|max-lines|max-procs|delimiter|arg-file))$/;
const ESCAPED = /\\(?:x[0-9a-fA-F]{1,2}|0?[0-7]{1,3}|[abefnrtv])/g;
const unescape = (text: string) => text.replace(ESCAPED, ansiText);

/** The name of a command; the shell the environment names is one. */
const nameOf = (word: string): string => (/^\$\{?(?:SHELL|BASH|0)\}?$/.test(word) ? "sh" : baseName(word));

/** The words from the command on, without the marks of kernel/shell-follow.ts. */
function commandOf({ words }: Segment): string[] {
  const rest = words.slice(words.findIndex((word) => !BEFORE_COMMAND.has(word))).map((word) => word.replaceAll("\u0004", ""));
  const at = commandIndex(rest);
  return at < 0 ? [] : rest.slice(at);
}

function printf([format = "", ...args]: readonly string[]): string {
  let out = "";
  let left = [...args];
  do {
    const before = left.length;
    out += unescape(format).replace(/%(?:%|[-+ #0-9.*]*[a-zA-Z])/g, (sign) => (sign === "%%" ? "%" : unescape(left.shift() ?? "")));
    if (left.length === before) left = [];
  } while (left.length);
  return out;
}

/** The text a command prints of its own: of any but the plain ones, what it is given with spaces, and the strings in that. */
function printed(seg: Segment, notes: Notes): string {
  const [name = "", ...args] = commandOf(seg);
  const own = (notes.get(seg)?.bodies ?? []).join("\n");
  switch (baseName(name)) {
    case "echo": case "print": case "yes":
      return unescape(args.slice(Math.max(0, args.findIndex((arg) => !/^-[a-zA-Z]+$/.test(arg)))).join(" "));
    case "printf":
      return printf(args[0] === "--" ? args.slice(1) : args);
    case "cat": case "tee":
      return own;
  }
  const texts = args.filter((arg) => /\s/.test(arg) && !arg.startsWith("<heredoc:"));
  return [own, ...texts.flatMap((arg) => [arg, ...Array.from(arg.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g), (m) => unescape(m[1] ?? m[2]))])].join("\n");
}

/** What a command reads, as `of` tells it of each command before it, whatever stands between. */
function given(seg: Segment, notes: Notes, of: (seg: Segment, notes: Notes) => string, spend: Spend): string {
  const out = new Set<string>();
  const seen = new Set<Segment>();
  const left = [...(notes.get(seg)?.from ?? [])];
  for (let one = left.pop(); one; one = left.pop()) {
    if (seen.has(one)) continue;
    seen.add(one);
    const more = notes.get(one)?.from ?? [];
    // Every command of a long pipe looks at all before it.
    spend(8 + more.length);
    more.forEach((before) => left.push(before));
    out.add(of(one, notes));
  }
  const text = [...(notes.get(seg)?.bodies ?? []), ...[...out].reverse()].filter(Boolean).join("\n");
  spend(text.length);
  return text;
}

/** These print what is in their files; grep does unless it is told to list them. */
const CONTENT = /^(?:cat|tac|head|tail|sort|uniq|cut|tr|sed|awk|jq|tee|xargs)$/;
/** The names a command prints, one on each line; of a command nobody knows here, those it is given. */
function names(seg: Segment, notes: Notes): string {
  const command = commandOf(seg);
  const [name = "", ...args] = [baseName(command[0] ?? ""), ...command.slice(1)];
  const lists = /^(?:[ef]?grep|rg)$/.test(name) ? args.some((arg) => /^-[a-zA-Z]*[lL]|^--files/.test(arg)) : name !== "" && !CONTENT.test(name);
  const named = namesOf(command) ?? (lists ? args.filter((arg) => !/^(?:-|<heredoc:)/.test(arg)) : []);
  return [...named, namesOf(command)?.length ? "" : printed(seg, notes)].filter(Boolean).join("\n");
}

/** The command behind xargs with the names it reads. */
function withNames(args: readonly string[], read: string): string[][] {
  let at = 0;
  let token = "";
  for (; at < args.length && args[at].startsWith("-"); at += 1) {
    const [, joined] = /^-[IJ](.+)$/.exec(args[at]) ?? [];
    if (/^-[IJ]/.test(args[at])) token = joined ?? args[at + 1] ?? "";
    if (XARGS_VALUED.test(args[at])) at += 1;
  }
  const command = args.slice(at);
  const all = read.split(token ? "\n" : /\s+/).map((name) => name.trim()).filter(Boolean);
  if (!command.length || !all.length || PLAIN.test(baseName(command[0]))) return [];
  return token ? all.map((name) => command.map((word) => word.replaceAll(token, () => name))) : [[...command, ...all]];
}

/** The commands a command comes to besides itself. */
function runs(seg: Segment, notes: Notes, spend: Spend): string[][] {
  // A heredoc or here-string is no argument.
  const bodies = notes.get(seg)?.bodies ?? [];
  const words = commandOf(seg).filter((word) => !word.startsWith("<heredoc:") && !bodies.includes(word));
  const [first = "", ...args] = words;
  const name = nameOf(first);
  // commandIndex skips these; what they are given is looked at here.
  const before = seg.words.slice(0, first === "" ? seg.words.length : Math.max(0, seg.words.indexOf(first))).map(baseName);
  // Behind a launcher too: nice xargs rm.
  const xargs = before.includes("xargs") || !NAMES_ONLY.has(name) ? seg.words.map(baseName).indexOf("xargs") : -1;
  if (xargs >= 0) return withNames(seg.words.slice(xargs + 1).filter((word) => !bodies.includes(word) && word !== "/dev/fd/63"), given(seg, notes, names, spend)).flatMap((made) => (spend(made.join(" ").length), [made]));
  const out: string[][] = [];
  if (name === "." || name === "source") {
    if (/^\/dev\/(?:stdin|fd\/)/.test(args[0] ?? "")) out.push(["sh", "-c", given(seg, notes, printed, spend)]);
    return out;
  }
  // Joined too: env -S"rm x", env -iS 'rm x', --split-string='rm x'.
  const split = before.includes("env") ? seg.words.findIndex((word) => SPLITS.test(word)) : -1;
  if (split >= 0) out.push(["sh", "-c", [SPLITS.exec(seg.words[split])?.[1] ?? "", ...seg.words.slice(split + 1)].join(" ")]);
  // "timeout 5 rm x": commandIndex knows timeout, not its time.
  let start = 0;
  if (LAUNCHER.test(name) || OF_LAUNCHER.test(first) || before.some((word) => LAUNCHER.test(word))) while (start < words.length && (OF_LAUNCHER.test(words[start]) || LAUNCHER.test(baseName(words[start])))) start += 1;
  if (start > 0 && start < words.length && !PLAIN.test(baseName(words[start]))) out.push(words.slice(start));
  const at = isRunner(name) ? 0 : NAMES_ONLY.has(name) ? -1 : words.findIndex((word) => isRunner(nameOf(word)));
  const call = /^(?:npx|npm|pnpm|bunx)$/.test(name) ? args.findIndex((arg) => /^(?:-c$|--call(?:=|$))/.test(arg)) : -1;
  if (call >= 0) out.push(["sh", "-c", args[call].startsWith("--call=") ? args[call].slice(7) : args[call + 1] ?? ""]);
  // "uv run -" reads Python from its input.
  const [runner, rest] = at >= 0 ? [nameOf(words[at]), words.slice(at + 1)] : /^uvx?$/.test(name) && args.some((arg) => /^(?:-|\/dev\/.*)$/.test(arg)) ? ["python3", ["-"]] : ["", []];
  const how = launch(runner, rest);
  if (how?.input) {
    // The code an interpreter has in its own heredoc is seen by every guard as it stands.
    if (at === 0 && !how.shell && !notes.get(seg)?.from.length) return out;
    const code = given(seg, notes, printed, spend);
    if (code) out.push([runner, how.shell || isPython(runner) ? "-c" : /^php/i.test(runner) ? "-r" : "-e", code]);
  } else if (at > 0 || (at === 0 && first.startsWith("$"))) out.push([runner, ...rest]);
  return out;
}

/** The commands of a line that are handed something, written out, each with the place of the command it belongs to. */
function handedCode(text: string, spend: Spend): Array<{ at?: number; code: string }> {
  // Also a name in pieces: 's'h.
  if (!CARRIES.test(text) && !CARRIES.test(text.replace(/["'\\]/g, ""))) return [];
  const notes: Notes = new Map();
  // Its length was paid for when the text was made; only signs that are read again cost.
  let paid = text.length;
  const again: Spend = (signs) => ((paid -= signs) < 0 ? (spend(-paid), void (paid = 0)) : undefined);
  return shellSegments(text, again, notes).flatMap((seg) => {
    const made = runs(seg, notes, spend);
    return made.length ? [{ at: notes.get(seg)?.at, code: made.map((words) => words.map(quote).join(" ")).join("; ") }] : [];
  });
}

/** Where a text goes: with the same way the same commands need no second look. */
const WAY = /\b(?:cd|chdir|pushd|popd)\b[^;&|\n]*/g;

/** The texts of a line, each new one once more with these commands before the ones they belong to. */
export function withHanded(texts: readonly string[], spend: Spend): string[] {
  const seen = new Set<string>();
  return texts.flatMap((text) => {
    const made = handedCode(text, spend);
    const key = JSON.stringify([made.map(({ code }) => code), text.match(WAY)]);
    if (!made.length || seen.has(key)) return [text];
    seen.add(key);
    let out = "";
    let end = 0;
    const placed = made.flatMap(({ at, code }) => (at === undefined ? [] : [{ at, code }])).sort((a, b) => a.at - b.at);
    for (const { at, code } of placed) [out, end] = [`${out}${text.slice(end, at)} ${code}; `, at];
    const whole = [out + text.slice(end), ...made.filter(({ at }) => at === undefined).map(({ code }) => code)].join("\n");
    spend(whole.length);
    return [text, whole];
  });
}
