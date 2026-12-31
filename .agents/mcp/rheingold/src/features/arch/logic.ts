/*
 * ---metadata---
 * type: app-source
 * @description: Arch rule logic (ADR 0013). 12d-1: the per-turn architecture approval from the user's own prompt ("approve architecture") and the check that a markdown write adding a `status: approved` line needs it. 12d-2: a new package.json under GITHUB/ or .agents/ needs an AGENTS.md with a profile line in its folder. 12d-3: a source write in a GITHUB/ repo without commits needs an approved ARCHITECTURE.md. 12d-4: .ts writes in Profile B or C packages are recorded and the next prompt gets their arch-check findings as a note. Pure over SessionPort, Paths and ArchTree.
 * @layer: business
 * @depends: kernel/ports.ts, kernel/types.ts, kernel/exclusions.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: isApproved is exported for the gate engine (GRL-01)
 */
import { EXCLUDED_DIRS, isCommanded, type Paths, type SessionPort, type Verdict } from "../../kernel/index.ts";

/** What the arch checks read from disk (Fs through io.ts). */
export interface ArchTree {
  exists(path: string): boolean;
  read(path: string): string | undefined;
  /** True when the repo at this folder has at least one commit (false without .git). */
  hasCommits(repo: string): boolean;
}

/** One arch-check finding, as the checker reports it (package-relative posix file). */
export type ArchFinding = { level: "error" | "warning"; rule: string; file: string; message: string };

/** Runs arch-check on a package folder (external.ts); undefined when the package is not Profile B or C. */
export interface ArchChecker {
  findings(pkg: string): ArchFinding[] | undefined;
}

/** The approval phrase; the kernel reader accepts it only as the user's direct command. */
const APPROVE = /approve architecture\b/;
/** Front matter types whose status is a design decision; a file named ARCHITECTURE.md or in an adr/ folder counts without one. */
const DECISION_TYPES = new Set(["adr", "architecture", "architecture-rule"]);
const PROFILE_LINE = /^\s*profile:\s*\S/im;
const PROFILE_CHECKED = /^\s*profile:\s*[BC]\b/im;
const MAX_TOUCHED = 50;
const MAX_NOTE_LINES = 10;
/** Top folders whose new packages must be declared (RULE.md 8, ADR 0013). */
const DECLARED_ROOTS = new Set(["GITHUB", ".agents"]);
/** Extensions that count as source for the new-repo design gate (12d-3). */
const SOURCE_EXTS = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "swift", "go", "rs", "java", "kt", "c", "cc", "cpp", "h", "hpp", "cs", "rb", "php", "vue", "svelte", "css", "scss", "html", "sh"]);

/** The YAML front matter at the top of a markdown text, or "" when there is none. */
const header = (text: string): string => /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text.replace(/\r\n/g, "\n"))?.[1] ?? "";

interface Scalar {
  value: string;
  /** The value goes on in further lines. */
  multi: boolean;
}

/** Every value the front matter gives a key, as YAML reads it: quoted keys, tags, quotes, comments and continuation lines. */
function fields(text: string, key: string): Scalar[] {
  const raw = header(text).split("\n");
  // The keys may share an indentation; deeper ones belong to a nested value.
  const indent = /^[ \t]*/.exec(raw.find((l) => /^\s*[^\s#]/.test(l)) ?? "")?.[0] ?? "";
  const lines = raw.map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l));
  const start = new RegExp(`^["']?${key}["']?[ \\t]*:(?:[ \\t]+(.*))?$`);
  return lines.flatMap((line, at) => {
    const first = start.exec(line);
    if (!first) return [];
    const end = lines.findIndex((l, n) => n > at && /^\S/.test(l));
    const more = lines.slice(at + 1, end < 0 ? undefined : end).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const joined = [(first[1] ?? "").replace(/^[>|][-+\d]*(?=\s|$)/, ""), ...more].join(" ").trim().replace(/^(?:[!&]\S*\s+)+/, "");
    return [{ value: (/^(["'])(.*?)\1/.exec(joined)?.[2] ?? joined.replace(/(?:^|\s+)#.*$/, "")).trim(), multi: more.length > 0 }];
  });
}

/** Authority only from one plain status line: approved, alone or with a note or date. A repeated or multi-line status, "approved-pending", body text and fenced examples give none. */
export function isApproved(text: string): boolean {
  const [status, ...others] = fields(text, "status");
  return status !== undefined && others.length === 0 && !status.multi && /^approved(?=$|\s*[(;,]|\s+\d{4}-\d\d-\d\d)/i.test(status.value);
}

/** Any approved-like status in a new text needs the authority, so an odd spelling cannot slip past it. */
const claimsApproval = (text: string): boolean => fields(text, "status").some(({ value }) => /^approved/i.test(value));

const isDecision = (path: string, text: string): boolean =>
  /(?:^|[\\/])(?:adr[\\/][^\\/]+|architecture\.md)$/i.test(path) || fields(text, "type").some(({ value }) => DECISION_TYPES.has(value.toLowerCase()));

/** User prompt: open the approval for this turn when the user says so; close it on every other prompt. Children never approve. */
export function onArchPrompt(session: SessionPort, userName: string, id: string, prompt: string): string | undefined {
  const state = session.read(id);
  const approved = !state.child && isCommanded(prompt, APPROVE);
  if (approved !== Boolean(state.archApproved)) session.patch(id, "arch", "archApproved", approved);
  return approved ? `Architecture approval is open for this turn only (${userName} wrote "approve architecture"). Set status: approved only on what ${userName} approved.` : undefined;
}

/** A write that turns the front matter status of a design decision (ADR, architecture) to approved passes only in an approved turn. */
export function checkApproval(session: SessionPort, userName: string, id: string, path: string, before: string, after: string): Verdict {
  if (!path.toLowerCase().endsWith(".md") || !isDecision(path, after) || !claimsApproval(after) || (isDecision(path, before) && isApproved(before))) return { allow: true };
  if (session.read(id).archApproved === true) return { allow: true };
  return {
    allow: false,
    reason: `status: approved needs ${userName}'s approval in this turn: ${userName} writes "approve architecture" at the start of their own message (RULE.md 9.2, ADR 0013). Ask ${userName} directly.`
  };
}

/** A Write that creates package.json under GITHUB/ or .agents/ (outside excluded folders) needs `<dir>/AGENTS.md` with a `profile:` line. */
export function checkNewPackage(paths: Paths, tree: ArchTree, userName: string, path: string): Verdict {
  const parts = paths.relative(paths.root, path).split(/[\\/]/);
  if (parts.at(-1) !== "package.json" || !DECLARED_ROOTS.has(parts[0] ?? "") || parts.some((p) => EXCLUDED_DIRS.has(p))) return { allow: true };
  if (tree.exists(path)) return { allow: true };
  const agents = paths.join(paths.root, ...parts.slice(0, -1), "AGENTS.md");
  if (PROFILE_LINE.test(tree.read(agents) ?? "")) return { allow: true };
  return {
    allow: false,
    reason: `A new package needs its AGENTS.md first: write ${paths.relative(paths.root, agents)} with purpose, \`profile: A|B|C\`, layer, public API, dependencies, file map and test command, and get ${userName}'s approval of the design (RULE.md 8, ADR 0013).`
  };
}

/** A source write in GITHUB/<repo>/ while the repo has no commit needs `<repo>/ARCHITECTURE.md` with `status: approved`. Repos with history pass. */
export function checkNewRepo(paths: Paths, tree: ArchTree, userName: string, path: string): Verdict {
  const parts = paths.relative(paths.root, path).split(/[\\/]/);
  const ext = (parts.at(-1) ?? "").split(".").slice(1).at(-1)?.toLowerCase() ?? "";
  if (parts[0] !== "GITHUB" || parts.length < 3 || !SOURCE_EXTS.has(ext) || parts.some((p) => EXCLUDED_DIRS.has(p))) return { allow: true };
  const repo = paths.join(paths.root, "GITHUB", parts[1]);
  if (tree.hasCommits(repo)) return { allow: true };
  if (isApproved(tree.read(paths.join(repo, "ARCHITECTURE.md")) ?? "")) return { allow: true };
  return {
    allow: false,
    reason: `GITHUB/${parts[1]} has no commit yet: write GITHUB/${parts[1]}/ARCHITECTURE.md (profile, layers, modules, diagrams, ADRs) and get ${userName}'s approval ("approve architecture", then status: approved) before the first source file (RULE.md 8, ADR 0013).`
  };
}

/** The nearest folder above `path` (inside the workspace) that has an AGENTS.md, when that AGENTS.md declares profile B or C (the profiles arch-check knows). */
export function checkedPackage(paths: Paths, tree: ArchTree, path: string): string | undefined {
  const parts = paths.relative(paths.root, path).split(/[\\/]/);
  if (parts[0] === ".." || parts.some((p) => EXCLUDED_DIRS.has(p))) return undefined;
  for (let n = parts.length - 1; n >= 1; n--) {
    const dir = paths.join(paths.root, ...parts.slice(0, n));
    const agents = tree.read(paths.join(dir, "AGENTS.md"));
    if (agents !== undefined) return PROFILE_CHECKED.test(agents) ? dir : undefined;
  }
  return undefined;
}

/** A Write / Edit of a .ts file in a Profile B or C package: remember it for the next prompt's note. */
export function recordTouch(session: SessionPort, paths: Paths, tree: ArchTree, id: string, path: string): void {
  if (!path.endsWith(".ts") || path.endsWith(".d.ts") || !checkedPackage(paths, tree, path)) return;
  const touched = session.read(id).archTouched ?? [];
  if (touched.includes(path) || touched.length >= MAX_TOUCHED) return;
  session.patch(id, "arch", "archTouched", (now) => [...new Set([...(now ?? []), path])]);
}

/** On a prompt: arch-check each package touched since the last prompt and report the findings of the touched files only; then forget them. */
export function touchedNotes(session: SessionPort, paths: Paths, tree: ArchTree, checker: ArchChecker, id: string): string | undefined {
  const touched = session.read(id).archTouched ?? [];
  if (touched.length === 0) return undefined;
  session.patch(id, "arch", "archTouched", (now) => (now ?? []).filter((path) => !touched.includes(path)));
  const byPackage = new Map<string, Set<string>>();
  for (const path of touched) {
    const pkg = checkedPackage(paths, tree, path);
    if (pkg) byPackage.set(pkg, (byPackage.get(pkg) ?? new Set()).add(paths.relative(pkg, path).split(/[\\/]/).join("/")));
  }
  const lines: string[] = [];
  for (const [pkg, files] of byPackage) {
    const name = paths.relative(paths.root, pkg).split(/[\\/]/).join("/");
    for (const f of checker.findings(pkg) ?? []) if (files.has(f.file)) lines.push(`- ${name}/${f.file}: ${f.level} ${f.rule}: ${f.message}`);
  }
  if (lines.length === 0) return undefined;
  const shown = lines.slice(0, MAX_NOTE_LINES);
  if (lines.length > shown.length) shown.push(`- ... ${lines.length - shown.length} more (npm run check:arch in the package)`);
  return `Arch-check on the files written since the last prompt (RULE.md 9.2, ADR 0013; a note, not a block):\n${shown.join("\n")}`;
}
