/*
 * ---metadata---
 * type: app-source
 * @description: What this session changed in which repository (REL-04 AC2, AC3, audit H2, S6). The state git tells before a tool is compared with the one after it, by content: a file or commit counts only when the tool really made it, whatever the host says about success. A change that is taken back or committed is closed again. What was there before, or what others do between two tools, is not the session's.
 * @layer: business
 * @depends: kernel/ports.ts, kernel/shell-words.ts, kernel/shell-command.ts, features/session/logic/repo-state.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: commits by branch tips, calls by command, nothing lost when git fails (REL-04b review 2)
 */
import { commandIndex, shellSegments, type RepoChange, type RepoState } from "../../../kernel/index.ts";
import type { EndDeps } from "./ports.ts";
import { at, limited, locate, newCommits, repoOf, repoState } from "./repo-state.ts";

/** Any content: a change noted without its result (trackWrite without states). */
export const ANY = "*";

const add = (all: readonly string[] | undefined, more: readonly string[]): string[] => [...new Set([...(all ?? []), ...more])];
/** Prints of the files the session has open in a repository, so later ones are taken the same way. */
export const lasts = (change: RepoChange | undefined): Record<string, string> => Object.fromEntries(Object.entries(change?.files ?? {}).map(([name, { last }]) => [name, last]));

/** Adds what a tool did between two states to the session's changes; nothing when they are equal. */
export function noteDelta(deps: EndDeps, id: string, repo: string, before: RepoState, after: RepoState, commits: readonly string[] = [], unsure = false): void {
  const names = add(Object.keys(before.files), Object.keys(after.files)).filter((name) => at(before.files, name) !== at(after.files, name));
  if (!names.length && !commits.length) return;
  if (!(deps.session.read(id).touched ?? []).includes(repo)) deps.session.patch(id, "session", "touched", (now) => add(now, [repo]));
  deps.session.patch(id, "session", "changes", (now) => {
    const known: RepoChange = at(now, repo) ?? { tips: before.tips, files: {}, commits: [] };
    if (unsure) return { ...now, [repo]: { ...known, unsure: add(known.unsure, names) } };
    const files = new Map(Object.entries(known.files));
    for (const name of names) {
      const [was, is, entry] = [at(before.files, name) ?? "", at(after.files, name) ?? "", files.get(name)];
      // Changed by others since this session's last change: what they left is older than the change now.
      const first = entry && (entry.last === was || entry.last === ANY) ? entry.first : was;
      if (is === "" || is === first) files.delete(name);
      else files.set(name, { first, last: is });
    }
    const left = known.unsure?.filter((name) => !names.includes(name));
    return { ...now, [repo]: { ...known, files: Object.fromEntries(files), commits: add(known.commits, commits), ...(left ? { unsure: left } : {}) } };
  });
}

/** The folders a command works in: its own, and the literal targets of `cd` and `git -C`. Nothing else of the command is read. */
function commandFolders(deps: EndDeps, command: string, cwd: string): string[] {
  const folders = [cwd];
  let now = cwd;
  for (const { words } of shellSegments(command)) {
    const start = commandIndex(words);
    const target = words[start] === "cd" ? words[start + 1] : words[start] === "git" && words[start + 1] === "-C" ? words[start + 2] : undefined;
    if (!target || /^[-~]|[$*?`]/.test(target)) continue;
    const folder = deps.paths.resolve(now, target);
    folders.push(folder);
    if (words[start] === "cd") now = folder;
  }
  return add(folders, []);
}

/** Places git could not tell about: the end of the session names them, and the engine shows it now and lets the work go on (ADR 0005). */
function missed(deps: EndDeps, id: string, places: readonly string[]): void {
  if (!places.length) return;
  deps.session.patch(id, "session", "touched", (now) => add(now, places));
  throw new Error(`git could not tell the state of ${places.join(", ")}; check there by hand what this session changes`);
}
const without = <T>(all: Record<string, T> | undefined, key: string): Record<string, T> => Object.fromEntries(Object.entries(all ?? {}).filter(([name]) => name !== key));
const openIn = (deps: EndDeps, id: string, repo: string) => lasts(at(deps.session.read(id).changes, repo));
/** Only this file, however its path is written; git gives its real name. */
const only = (name: string): string => `:(top,icase,literal)${name}`;

/** Before a tool that writes the file at `path`. */
export function beforeWrite(all: EndDeps, id: string, path: string): void {
  const deps = limited(all);
  const place = locate(deps, path);
  if (!place) return;
  const state = repoState(deps, place.repo, openIn(deps, id, place.repo), only(place.name));
  if (!state) return missed(deps, id, [place.repo]);
  deps.session.patch(id, "session", "watch", (now) => ({ ...now, files: { ...now?.files, [path]: { ...place, state } } }));
}

/** Compares a written file; false = git failed and it stays open. */
function closeWrite(deps: EndDeps, id: string, path: string, unsure: boolean): boolean {
  const open = at(deps.session.read(id).watch?.files, path);
  const after = open && repoState(deps, open.repo, open.state.files, only(open.name));
  if (open && !after) return false;
  if (open && after) noteDelta(deps, id, open.repo, open.state, after, [], unsure);
  deps.session.patch(id, "session", "watch", (now) => ({ ...now, files: without(now?.files, path) }));
  return true;
}

/** After it. `ok` false = the tool failed: then a difference is the work of others. */
export function afterWrite(all: EndDeps, id: string, path: string, ok: boolean): void {
  const open = at(all.session.read(id).watch?.files, path);
  if (!open) return;
  if (!ok) all.session.patch(id, "session", "watch", (now) => ({ ...now, files: without(now?.files, path) }));
  else if (!closeWrite(limited(all), id, path, false)) missed(all, id, [open.repo]);
}

/** Compares a repository with its state before the commands at work there; the state now, or undefined when git failed. */
function compare(deps: EndDeps, id: string, repo: string, before: RepoState, unsure = false): RepoState | undefined {
  const after = repoState(deps, repo, before.files);
  const commits = after && (after.tips.every((tip) => before.tips.includes(tip)) ? [] : newCommits(deps, repo, before.tips));
  if (!after || !commits) return undefined;
  noteDelta(deps, id, repo, before, after, unsure ? [] : commits, unsure);
  return after;
}

/** Before a shell command; `call` tells calls that run at the same time apart. */
export function beforeShell(all: EndDeps, id: string, command: string, cwd: string, call: string): void {
  const deps = limited(all);
  const [lost, seen]: [string[], Set<string>] = [[], new Set()];
  for (const folder of commandFolders(deps, command, cwd)) {
    const repo = repoOf(deps, folder);
    if (!repo) {
      // No repository, or no time left to ask.
      if (deps.late()) lost.push(folder);
      continue;
    }
    if (seen.has(repo)) continue;
    seen.add(repo);
    const known = at(deps.session.read(id).watch?.repos, repo);
    // Another command is still at work here: what it did so far is noted, and both are compared with the state now.
    const state = known ? compare(deps, id, repo, known.state) : repoState(deps, repo, openIn(deps, id, repo));
    if (!state) lost.push(repo);
    if (state || known) deps.session.patch(id, "session", "watch", (now) => ({ ...now, repos: { ...now?.repos, [repo]: { state: state ?? known!.state, calls: [...(at(now?.repos, repo)?.calls ?? []), call] } } }));
  }
  missed(all, id, lost);
}

/** After a shell command, also a failed one: it can have changed files before it failed. */
export function afterShell(all: EndDeps, id: string, call: string): void {
  const deps = limited(all);
  const lost: string[] = [];
  for (const [repo, { state, calls }] of Object.entries(deps.session.read(id).watch?.repos ?? {})) {
    if (!calls.includes(call)) continue;
    const after = compare(deps, id, repo, state);
    if (!after) lost.push(repo);
    deps.session.patch(id, "session", "watch", (watch) => {
      const left = [...(at(watch?.repos, repo)?.calls ?? [])];
      if (left.includes(call)) left.splice(left.indexOf(call), 1);
      // What could not be compared stays open for the end of the turn.
      return { ...watch, repos: left.length || !after ? { ...watch?.repos, [repo]: { state: after ?? state, calls: left } } : without(watch?.repos, repo) };
    });
  }
  missed(all, id, lost);
}

/** The turn is over: calls nobody reported are closed. What differs there may be the work of others, so it is only named. What git cannot tell stays open. */
export function settle(all: EndDeps, id: string): void {
  const { watch } = all.session.read(id);
  if (!watch) return;
  const deps = limited(all);
  for (const path of Object.keys(watch.files ?? {})) closeWrite(deps, id, path, true);
  // A command that was reported, but could not be compared then, is the session's own.
  for (const [repo, { state, calls }] of Object.entries(watch.repos ?? {})) {
    if (compare(deps, id, repo, state, calls.length > 0)) deps.session.patch(id, "session", "watch", (now) => ({ ...now, repos: without(now?.repos, repo) }));
  }
  const left = deps.session.read(id).watch;
  if (!Object.keys(left?.files ?? {}).length && !Object.keys(left?.repos ?? {}).length) deps.session.patch(id, "session", "watch", undefined);
}
