/*
 * ---metadata---
 * type: app-source
 * @description: Spawn guard facts (ADR 0018 points 4 and 7, SMF-03 3g), pure: credential commands agents may not run (logins, printed keys; three status forms allowed), the route-switch sentence in the user's own prompt, the route-table edit check (only the approved family's row) and the shell check (shell never writes the table).
 * @layer: business
 * @depends: kernel/shell-words.ts, kernel/shell-command.ts, kernel/shell-reads.ts, kernel/shell-follow.ts, kernel/types.ts, .agents/mcp/rheingold/adr/0018-spawn-by-model-family.md, kernel/shell-place.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: no guard for Pi, the program is gone (PIR-02)
 */
import { baseName, budget, codeOf, commandIndex, followedSegments, globsOf, globWords, inTime, openingCommand, readingCall, shellSegments, TOO_MUCH, type Segment, type ShellPlace, type Verdict } from "../../../kernel/index.ts";

/** Credential: any login of a CLI that spawns children is the user's own step (`!`); only these status forms pass. */
const STATUS_FORMS: readonly string[][] = [["agy", "login", "--status"], ["codex", "login", "status"], ["claude", "auth", "status"]];

/** The credential command in a shell line, or undefined. Words in quotes and heredocs are data, not commands. */
export function credentialCommand(command: string): string | undefined {
  for (const seg of shellSegments(command)) {
    const at = commandIndex(seg.words);
    if (at < 0) continue;
    const [bin, ...args] = seg.words.slice(at);
    const name = baseName(bin);
    const plain = args.filter((a) => !a.startsWith("<heredoc:"));
    const status = STATUS_FORMS.some(([b, ...rest]) => b === name && rest.every((w, i) => plain[i] === w) && plain.length === rest.length);
    if (status) continue;
    if ((name === "agy" || name === "codex") && plain[0] === "login") return `${name} login`;
    if (name === "claude" && ((plain[0] === "auth" && plain[1] !== "status") || plain[0] === "login" || plain[0] === "setup-token")) return `claude ${plain.slice(0, 2).join(" ")}`.trim();
  }
  return undefined;
}

export function credentialReason(found: string): string {
  return `Credentials: \`${found}\` logs in or prints a key. Agents never do that (ADR 0018 point 7); the user runs it with "!". Status checks pass: agy login --status, codex login status, claude auth status.`;
}

export type FamilyName = "Claude" | "GPT" | "Gemini";
export interface RouteSwitch {
  family: FamilyName;
  route: string;
}

const FAMILY_WORDS: Record<string, FamilyName> = { claude: "Claude", gpt: "GPT", openai: "GPT", chatgpt: "GPT", gemini: "Gemini" };
const ROUTE_WORDS: Record<string, string> = { claude: "claude", codex: "codex", google: "google", agy: "google", antigravity: "google", openrouter: "openrouter", cursor: "cursor" };

/**
 * The family and route a prompt names, or undefined: the first family word, then the first route word after it
 * ("GPT'yi OpenRouter ile baslat", "Gemini -> google", "Claude -> claude"). Read only from the user's own text.
 */
export function parseSwitch(prompt: string): RouteSwitch | undefined {
  const words = [...prompt.toLowerCase().matchAll(/[a-z]+/g)].map((m) => m[0]);
  const at = words.findIndex((w) => FAMILY_WORDS[w] !== undefined);
  if (at < 0) return undefined;
  const route = words.slice(at + 1).find((w) => ROUTE_WORDS[w] !== undefined);
  return route ? { family: FAMILY_WORDS[words[at]], route: ROUTE_WORDS[route] } : undefined;
}

/** A family word opens the command, optionally after a verb ("switch GPT to openrouter"). */
const SWITCH_START = /(?:(?:switch|route|move|set|run)\s+)?(?:claude|gpt|openai|chatgpt|gemini)\b(?:'\w+)?/;
/** An arrow or a switch verb: naming a family and a route side by side is not a switch. */
const SWITCH_VERB = /->|=>|\u2192|\b(?:switch|route|move|set|run|use|start|baslat(?:alim)?|gecir(?:elim)?|gecsin|gec|cevir(?:elim)?|kullan(?:alim|sin)?|calistir(?:alim)?|al|olsun)\b/;

/** The route a switch leaves: "from codex", "instead of codex", "codex'ten", "codex yerine". */
const LEFT_ROUTE = /\b(?:from|instead of)\s+[a-z]+|\b[a-z]+(?:'[dt][ae]n\b|\s+yerine\b)/g;

/** The switch the user commands in this prompt: one family and exactly one destination route; two routes left over name none. */
export function commandedSwitch(prompt: string): RouteSwitch | undefined {
  const clause = openingCommand(prompt, SWITCH_START)?.clause;
  if (!clause || !SWITCH_VERB.test(clause) || /\b(?:means|is|was|does|opens|says)\b/.test(clause)) return undefined;
  const target = clause.replace(LEFT_ROUTE, " ");
  const found = parseSwitch(target);
  const family = Object.keys(FAMILY_WORDS).find((w) => FAMILY_WORDS[w] === found?.family && target.includes(w)) ?? "";
  const routes = new Set([...target.slice(target.indexOf(family) + family.length).matchAll(/[a-z]+/g)].map((m) => ROUTE_WORDS[m[0]]).filter(Boolean));
  return routes.size === 1 ? found : undefined;
}

export const ROUTE_FILE = "spawn-routes.md";
const isRouteFile = (path: string | undefined) => path !== undefined && baseName(path.replace(/\\/g, "/")).toLowerCase() === ROUTE_FILE;

/** One table row as cells, or undefined for any other line. */
function rowCells(line: string): string[] | undefined {
  if (!/^\s*\|/.test(line) || /^\s*\|[\s|:-]+\|\s*$/.test(line)) return undefined;
  return line.split("|").slice(1, -1).map((c) => c.trim());
}

/** Lines of `after` that differ from `before`, pairwise; a changed line count counts as a structural change. */
function changedLines(before: string, after: string): { old: string; next: string }[] | undefined {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length !== b.length) return undefined;
  return a.flatMap((old, i) => (old === b[i] ? [] : [{ old, next: b[i] }]));
}

export interface RouteEdit {
  allow: boolean;
  reason?: string;
  /** The family row before and after, for the switch log. */
  old?: string;
  next?: string;
}

const deny = (why: string): RouteEdit => ({
  allow: false,
  reason: `Route table: ${why}. A line of .agents/spawn-routes.md changes only through Edit / Write, in a turn where the user's own message names the family and the new route (ADR 0018 point 4), never in a child; the edit may touch only that family's row and last-updated. A script that only names the table is refused too, as it could write: put such a text into its file with Edit or Write.`
});

/** Edit / Write of the route table: only the approved family's row (and front-matter last-updated) may change, to the approved route. */
export function checkRouteEdit(path: string | undefined, before: string | undefined, after: string | undefined, approved: RouteSwitch | undefined, child: boolean): RouteEdit {
  if (!isRouteFile(path)) return { allow: true };
  if (child) return deny("a child never edits it");
  if (!approved) return deny("no switch sentence in this turn");
  if (before === undefined || after === undefined) return deny("the change cannot be read");
  const changed = changedLines(before, after);
  if (!changed) return deny("rows were added or removed");
  const rows = changed.filter((c) => !/^last-updated:/.test(c.old) || !/^last-updated:/.test(c.next));
  if (rows.length !== 1) return deny(rows.length === 0 ? "nothing but last-updated changed" : "more than one row changed");
  const [{ old, next }] = rows;
  const was = rowCells(old);
  const now = rowCells(next);
  if (!was || !now || was[0] !== approved.family || now[0] !== approved.family) return deny(`only the ${approved.family} row may change`);
  if (now[1] !== approved.route) return deny(`the ${approved.family} route must become "${approved.route}"`);
  return { allow: true, old, next };
}

/** Commands that only read a file named on their line. */
const READ_ONLY = new Set(["cat", "head", "tail", "less", "more", "grep", "rg", "wc", "diff", "ls", "stat", "file", "md5", "shasum", "awk", "sed", "jq", "sort", "uniq", "cut"]);

/** Words of the shell before a command. */
const WRAP = /^(?:do|then|else|elif|if|while|until|!|\{)$/;
/** These also read what a glob gives them; a loop hands it on, and is judged there. */
const GLOB_READS = new Set(["for", "select", "echo", "print", "printf", "cd", "pushd", "du", "test", "[", "[[", "basename", "dirname", "realpath", "open", "tree"]);

/** After a switch the table is committed: add and status leave the file as it is. Nothing before git, and only -C before the command: a config could run a program. */
const gitKeeps = (command: string, [git, ...rest]: string[]): boolean => {
  const at = rest[0] === "-C" ? 2 : 0;
  // What prints the name of the table may not hand it on: rm $(git status --short <table>).
  const prints = rest[at] === "status" || rest.slice(at + 1).some((arg) => arg.startsWith("-"));
  return git === "git" && (rest[at] === "add" || rest[at] === "status") && !(prints && /\$\(|[`|]|[<=]\(/.test(command));
};

/** Shell never writes the route table, not even in a switch turn: a redirect to it, a reading command that writes, or any other command naming it. With a place also a glob that takes it counts. */
export function routeShellVerdict(command: string, place?: ShellPlace, spend = budget()): Verdict {
  const lines = followedSegments(command, spend);
  const found = lines && inTime(() => lines.map((line) => routeLine(command, line, place, spend)).find((verdict) => !verdict.allow) ?? { allow: true });
  return found ?? { allow: false, reason: deny(TOO_MUCH).reason };
}

function routeLine(command: string, line: readonly Segment[], place: ShellPlace | undefined, spend: ReturnType<typeof budget>): Verdict {
  const globs = place && globsOf(command, line, place, spend);
  for (const seg of line) {
    const hits = (word: string) => isRouteFile(word) || globs?.takes(seg.words, word) === true;
    if (seg.redirects.some(hits)) return { allow: false, reason: deny("a shell redirect writes it").reason };
    let at = commandIndex(seg.words);
    // The name itself is refused in a loop too; what a glob may take only by the command behind the words of the shell.
    const named = at >= 0 && seg.words.slice(at + 1).some((word) => word.toLowerCase().includes(ROUTE_FILE));
    while (!named && at >= 0 && WRAP.test(seg.words[at] ?? "")) at += 1;
    if (at < 0 || at >= seg.words.length) continue;
    const name = baseName(seg.words[at]);
    const args = seg.words.slice(at + 1);
    const code = globs && codeOf(name, args);
    const inner = code === undefined ? undefined : routeShellVerdict(code, globs?.inner, spend);
    if (inner?.allow === false) return inner;
    const made = readingCall(name, args);
    const met = name === "find" ? made.any.length > 0 && globs?.finds(seg.words, args) === true : !GLOB_READS.has(name) && globWords(name, args).some(hits);
    if ((!named && !met && !made.files.some(hits)) || gitKeeps(command, seg.words)) continue;
    if (!READ_ONLY.has(name) || made.any.length || made.files.some(hits)) return { allow: false, reason: deny(`"${name}" in a shell`).reason };
  }
  return { allow: true };
}

/** One JSON line for the switch log. */
export function switchLine(at: Date, session: string, host: string | undefined, approved: RouteSwitch, edit: RouteEdit): string {
  return `${JSON.stringify({ time: at.toISOString(), session, host: host ?? "unknown", family: approved.family, route: approved.route, old: edit.old, new: edit.next })}\n`;
}
