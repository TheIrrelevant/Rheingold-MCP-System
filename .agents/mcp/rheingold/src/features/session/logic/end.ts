/*
 * ---metadata---
 * type: app-source
 * @description: Session end protocol: the "session end" / "/end" request, repositories written in the session, what is still open per repository, and the protocol text; the attempt itself and the Stop gate are in attempt.ts. Pure over SessionPort, Git, Paths and a file check.
 * @layer: business
 * @depends: kernel/ports.ts, features/session/logic/changes.ts, features/session/logic/repo-state.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: openWork, open work as records (REL-07b review 1)
 */
import { isRequested, isSlashCommand, type RepoChange } from "../../../kernel/index.ts";
import { ANY, lasts, noteDelta } from "./changes.ts";
import type { EndDeps } from "./ports.ts";
import { at, locate, newCommits, repoState, run } from "./repo-state.ts";

/** The end phrase; it opens no permission, so it may open any clause of the message, but not as the name of the protocol or its hook. */
const END_REQUEST = /session end\b/;

/** True when the user writes "session end" (or "/end"). */
export function isEndRequest(prompt: string): boolean {
  return isSlashCommand(prompt, "end") || isRequested(prompt, END_REQUEST);
}

const git = (deps: EndDeps, cwd: string, args: string[]): string | undefined => run(deps, cwd, args)?.trim();

/** A third-party checkout directly under the workspace Tools/ (marked by Tools/TOOLS.md); it is never pushed upstream. */
export function isWorkspaceTool(deps: Pick<EndDeps, "paths" | "exists">, repo: string): boolean {
  const parent = deps.paths.dirname(repo);
  return deps.paths.basename(parent) === "Tools" && deps.exists(deps.paths.join(parent, "TOOLS.md"));
}

/** Remembers a written file with its repository for the end check, whatever it holds then. Paths outside a repository are ignored. */
export function trackWrite(deps: EndDeps, id: string, path: string): void {
  const place = locate(deps, path);
  if (!place || isWorkspaceTool(deps, place.repo)) return;
  const tips = repoState(deps, place.repo)?.tips ?? [];
  noteDelta(deps, id, place.repo, { tips, files: {} }, { tips, files: { [place.name]: ANY } });
}

const some = (files: readonly string[]): string => `${files.slice(0, 8).join(", ")}${files.length > 8 ? ` and ${files.length - 8} more` : ""}`;

/** Commits of the session that no remote has, also after a branch switch; undefined when git fails. An amended or dropped one is gone. */
function unpushed(deps: EndDeps, repo: string, change: RepoChange): string[] | undefined {
  // Of a file noted without its result any later commit that holds it counts.
  const loose = Object.keys(change.files).filter((file) => change.files[file].last === ANY);
  const own = change.commits.length ? newCommits(deps, repo, []) : [];
  const holding = loose.length ? newCommits(deps, repo, change.tips, loose) : [];
  return own && holding && [...new Set([...own.filter((commit) => change.commits.includes(commit)), ...holding])];
}

/** A commit with the branches that hold it and where they go. */
function placed(deps: EndDeps, repo: string, commit: string): string {
  const refs = git(deps, repo, ["for-each-ref", "--contains", commit, "--format=%(refname:short) %(upstream:short)", "refs/heads"])?.split("\n").filter(Boolean) ?? [];
  const on = refs.map((ref) => ref.split(" ")).map(([branch, upstream]) => (upstream ? `${branch} -> ${upstream}` : `${branch}, no upstream branch; push with -u`));
  return `${commit.slice(0, 7)} (${on.join("; ") || "on no branch"})`;
}

/** One thing that is still open: how it is told, which files or commits it is about (in full, only the session's own), and a next step that loses nothing. */
export interface OpenItem {
  text: string;
  about: string[];
  next: string;
}

const BY_HAND = "run git status there by hand and tell the user what it says";

/**
 * What is still open in one repository of this session's own work: files that still hold its last change, and commits not
 * pushed. What was there before or came from others is named, so nobody commits it by mistake, but never asked for.
 */
export function openWork(deps: EndDeps, repo: string, change: RepoChange = { tips: [], files: {}, commits: [] }): OpenItem[] {
  const found: OpenItem[] = [];
  if (git(deps, repo, ["status", "--porcelain"]) !== "") {
    const now = repoState(deps, repo, lasts(change));
    const open = Object.entries(change.files).filter(([file, { last }]) => at(now?.files, file) !== undefined && (last === ANY || at(now?.files, file) === last)).map(([file]) => file);
    const mixed = open.filter((file) => change.files[file].first !== "");
    const others = Object.keys(now?.files ?? {}).filter((file) => !open.includes(file));
    // A state git cannot tell counts as open.
    if (!now) found.push({ text: `${repo}: uncommitted changes cannot be read, git failed; check them by hand`, about: [`${repo}: files unknown`], next: BY_HAND });
    else if (open.length) {
      const hints = [mixed.length ? `changes of others too in ${some(mixed)}: commit only this session's part` : "", others.length ? `leave alone what is not from it: ${some(others)}` : ""].filter(Boolean);
      const next = mixed.length ? `commit the files of this session by name; of ${some(mixed)} only its own part, and where that cannot be told apart leave the file and say so` : "commit these files by name, or say why they stay";
      found.push({ text: `${repo}: uncommitted changes of this session: ${some(open)}${hints.length ? ` (${hints.join("; ")})` : ""}`, about: open.map((file) => `${repo}: file ${file}`), next });
    }
  }
  const commits = unpushed(deps, repo, change);
  if (!commits) found.push({ text: `${repo}: unpushed commits cannot be read, git failed; check them by hand`, about: [`${repo}: commits unknown`], next: BY_HAND });
  else if (commits.length) {
    const places = commits.slice(0, 4).map((commit) => placed(deps, repo, commit)).join(", ");
    // Of all commits, not only those named: a branch nobody pushed yet is the user's decision.
    const held = git(deps, repo, ["for-each-ref", ...commits.flatMap((commit) => ["--contains", commit]), "--format=%(refname:short) %(upstream:short)", "refs/heads"]);
    const bare = held?.split("\n").map((ref) => ref.split(" ")).filter(([branch, upstream]) => branch && !upstream).map(([branch]) => branch) ?? [];
    const next = bare.length ? `ask the user whether ${some(bare)} may be pushed; only then push with -u` : "push them; if that is refused or not wanted, leave the commits as they are and say so";
    found.push({ text: `${repo}: commits not pushed: ${places}${commits.length > 4 ? ` and ${commits.length - 4} more` : ""}`, about: commits.map((commit) => `${repo}: commit ${commit}`), next });
  }
  return found;
}

export const repoProblems = (deps: EndDeps, repo: string, change?: RepoChange): string[] => openWork(deps, repo, change).map(({ text }) => text);

export function endProtocol(deps: EndDeps, id: string): string {
  const { touched = [], changes } = deps.session.read(id);
  const own: string[] = [];
  const perhaps: string[] = [];
  for (const repo of touched.filter((one) => !isWorkspaceTool(deps, one))) {
    const change = at(changes, repo);
    const files = Object.keys(change?.files ?? {});
    // Listed as the session's only with work that is still open, or noted without its result.
    if (change && (files.some((file) => change.files[file].last === ANY) || repoProblems(deps, repo, change).length)) {
      own.push(`${repo}${files.length ? ` (${some(files)})` : ""}`);
      if (change.unsure?.length) perhaps.push(`${repo} (${some(change.unsure)})`);
    } else if (!change || change.unsure?.length) perhaps.push(`${repo}${change?.unsure ? ` (${some(change.unsure)})` : ""}`);
  }
  return [
    `RHEINGOLD SESSION END PROTOCOL. The user is closing the session ${id}. Do these steps in order:`,
    `1. Commit and push the work of this session. Stage its files by name; leave changes that were there before, or that others made, alone. Update CHANGELOG.md where the repository has one. Repositories written this session: ${own.length ? own.join(", ") : "none recorded"}.${perhaps.length ? ` Perhaps also, not proven; look before you commit: ${perhaps.join(", ")}.` : ""}`,
    `2. Update masterplan.md where this session changed it: tick finished items and move them to Done with the date, add or move items ${deps.userName} ordered; then call plan_calendar_sync. Skip when nothing in the plan changed.`,
    "3. Record what this session taught with experience_add (one Do or Do Not lesson per call, per project); session_end counts only what this session saved.",
    `4. If a plan item is left mid-way, call handoff_write with session "${id}": the plan item it serves, the task as the user gave it, done items (with commits), what is half done, the next concrete step, how to run it, and warnings. Short-term only; long-term work stays in masterplan.md. A session with an empty context must be able to continue from it alone.`,
    `5. Call session_end with session "${id}" and remaining set to true when step 4 applied, false otherwise.`,
    "6. Report to the user, in their language: commits pushed, masterplan.md changes, lessons recorded, and the handoff note if any."
  ].join("\n");
}
