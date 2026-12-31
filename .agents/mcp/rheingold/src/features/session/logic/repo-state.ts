/*
 * ---metadata---
 * type: app-source
 * @description: What git tells about a repository, for comparing two moments (REL-04): changed files with a print of their content, the tips of its branches, and the commits that came after given tips. Undefined always means git failed, never "nothing".
 * @layer: business
 * @depends: kernel/ports.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, out of changes.ts (REL-04b review 2)
 */
import type { RepoState } from "../../../kernel/index.ts";
import type { EndDeps } from "./ports.ts";

/** For all git calls of one hook event; the shortest hook limit is 5 s (agy). */
const EVENT_MS = 3500;
/** Reading more changed files than this takes too long; size and time have to do for the new ones. */
const MANY = 1000;

export const run = (deps: EndDeps, repo: string, args: string[]): string | undefined => deps.git.run(repo, args, EVENT_MS);
/** A name from git can be any text, also one every object knows. */
export const at = <T>(all: Readonly<Record<string, T>> | undefined, name: string): T | undefined => (all && Object.hasOwn(all, name) ? all[name] : undefined);

/** The same deps with one time budget for all their git calls; when it is used up (`late`), git fails. */
export function limited(deps: EndDeps): EndDeps & { late(): boolean } {
  const { now } = deps;
  if (!now) return { ...deps, late: () => false };
  const end = now() + EVENT_MS;
  return { ...deps, late: () => now() >= end, git: { ...deps.git, run: (repo, args) => (end - now() > 0 ? deps.git.run(repo, args, Math.ceil(end - now())) : undefined) } };
}

/**
 * Commit, branch tips and changed files of a repository, or only the files a pathspec names. `like`: prints to compare with; a
 * file is read the way its print there was, by content or ("~") by size and time.
 */
export function repoState(deps: EndDeps, repo: string, like: Readonly<Record<string, string>> = {}, spec?: string): RepoState | undefined {
  const out = run(deps, repo, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", ...(spec === undefined ? [] : ["--", spec])]);
  if (out === undefined) return undefined;
  let head = "";
  const files = new Map<string, string>();
  const parts = out.split("\0");
  const print = (name: string, mark = "") => {
    const cheap = at(like, name)?.includes("~") ?? parts.length > MANY;
    files.set(name, `${mark}${deps.print?.(deps.paths.join(repo, name), cheap) ?? "gone"}`);
  };
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (line.startsWith("# branch.oid ")) head = line.slice(13).replace("(initial)", "");
    // Fields before the path: 8 for a change, 9 for a rename (its old path follows), 10 for a conflict.
    const fields = { "1": 8, "2": 9, u: 10, "?": 1 }[line[0]];
    if (!fields || line[1] !== " ") continue;
    const words = line.split(" ");
    // The executable bit and the state of a submodule are changes the content does not show.
    print(words.slice(fields).join(" "), line[0] === "?" ? "" : `${words[2] === "N..." ? "" : words[2]}${words[5] === "100755" ? "x" : ""}`);
    if (line[0] === "2") print(parts[++i]);
  }
  const heads = spec === undefined ? run(deps, repo, ["for-each-ref", "--format=%(objectname)", "refs/heads"]) : "";
  return heads === undefined ? undefined : { tips: [...new Set([head, ...heads.split("\n")].filter(Boolean))], files: Object.fromEntries(files) };
}

/** Commits of this repository that `tips` do not reach and no remote has, newest first; with `files` only those that hold one of them. */
export function newCommits(deps: EndDeps, repo: string, tips: readonly string[], files?: readonly string[]): string[] | undefined {
  // Without a first commit there is no HEAD to start from.
  const from = run(deps, repo, ["rev-parse", "--verify", "--quiet", "HEAD"]) === undefined ? ["--branches"] : ["--branches", "HEAD"];
  return run(deps, repo, ["rev-list", ...from, "--not", "--remotes", ...tips, "--", ...(files ?? []).map((file) => `:(top,literal)${file}`)])?.split("\n").filter(Boolean);
}

/** The repository a folder lies in. */
export const repoOf = (deps: EndDeps, folder: string): string | undefined => run(deps, folder, ["rev-parse", "--show-toplevel"])?.trim() || undefined;

/** Repository of a file and its name there as git writes it; also when its folder is not there (any more). */
export function locate(deps: EndDeps, path: string): { repo: string; name: string } | undefined {
  let folder = deps.paths.dirname(path);
  let repo = repoOf(deps, folder);
  while (!repo && !deps.exists(folder) && deps.paths.dirname(folder) !== folder) {
    folder = deps.paths.dirname(folder);
    repo = repoOf(deps, folder);
  }
  if (!repo) return undefined;
  // A path through a link is no path below the repository, so git names the folder.
  const prefix = run(deps, folder, ["rev-parse", "--show-prefix"])?.trim();
  return { repo, name: prefix === undefined ? deps.paths.relative(repo, path) : `${prefix}${deps.paths.relative(folder, path)}` };
}
