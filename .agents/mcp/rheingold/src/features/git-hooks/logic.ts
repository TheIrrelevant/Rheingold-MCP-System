/*
 * ---metadata---
 * type: app-source
 * @description: Workspace git checks: pre-commit (no added Turkish lines, metadata headers kept, CHANGELOG.md staged when the repo has one), pre-push (the outgoing commits of every pushed ref update CHANGELOG.md). Pure over the Git port and Paths; file presence is handed in.
 * @layer: business
 * @depends: kernel/ports.ts, kernel/checked-path.ts, kernel/file-checks.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: no header asked of a README
 */
import { hasMetadata, isChecked, isReadme, newBlockedLines, type BlockedChars, type Git, type Paths } from "../../kernel/index.ts";

export interface GitHooksDeps {
  git: Git;
  paths: Paths;
  /** True when a file exists. */
  exists(path: string): boolean;
  /** Characters a commit may not add (Config.blockedChars); undefined blocks nothing. */
  blocked?: BlockedChars;
}

const CHANGELOG = "CHANGELOG.md";

/** One staged change: git's letter for it, the file, its name in HEAD when it was renamed, and the ids of its content now and before; undefined = no plain file (a link, a submodule, nothing). */
interface Staged {
  kind: string;
  file: string;
  old: string;
  now?: string;
  was?: string;
}

/** Every staged change, deletions and renames included; undefined when git fails. Names come as they are (-z), not quoted. */
function stagedChanges(git: Git, repo: string): Staged[] | undefined {
  const parts = git.run(repo, ["diff", "--cached", "--raw", "--no-abbrev", "-z", "--find-renames", "--ignore-submodules=none"])?.split("\0");
  if (!parts) return undefined;
  const changes: Staged[] = [];
  for (let i = 0; parts[i]; i += 2) {
    // ":<old mode> <new mode> <old id> <new id> <letter>"
    const [before, after, was, now, letter] = parts[i].slice(1).split(" ");
    const old = parts[i + 1];
    // A rename names its old path first.
    if (letter[0] === "R" || letter[0] === "C") i++;
    changes.push({ kind: letter[0], file: parts[i + 1], old, ...(after.startsWith("100") ? { now } : {}), ...(before.startsWith("100") ? { was } : {}) });
  }
  return changes;
}

/** Returns the list of problems; empty means the commit may proceed. */
export function preCommit(deps: GitHooksDeps, repo: string): string[] {
  const { git, paths } = deps;
  const staged = stagedChanges(git, repo);
  // The index of this commit, not the work tree: git hands a partial commit its own.
  const changelog = git.run(repo, ["ls-files", "-z", "--", CHANGELOG]);
  if (!staged || changelog === undefined) return ["The staged changes cannot be read"];
  const errors: string[] = [];
  // By id: a file name can read like a place in git ("0:a.ts").
  const text = (id: string) => git.run(repo, ["cat-file", "blob", id]);
  for (const { kind, file, old, now, was } of staged) {
    const path = paths.join(repo, file);
    if (!now || !isChecked(paths, repo, path)) {
      continue;
    }
    // Only the same file, edited or renamed, keeps its old lines and its missing header; an added or copied one is new.
    const goesOn = was !== undefined && kind !== "A" && kind !== "C";
    const after = text(now);
    const before = goesOn ? text(was) : "";
    if (after === undefined || before === undefined) {
      errors.push(`${file} cannot be read`);
      continue;
    }
    if (newBlockedLines(deps.blocked, before, after).length > 0) {
      errors.push(`${deps.blocked?.name} characters added in ${file}`);
    }
    const legacy = goesOn && hasMetadata(paths, paths.join(repo, old), before) === false;
    // GitHub needs no header in a README; the write hook asks for it here (rules/github.md GH-1).
    if (!isReadme(paths, path) && hasMetadata(paths, path, after) === false && !legacy) {
      errors.push(`Missing metadata header in ${file}`);
    }
  }
  if (changelog !== "" && staged.length > 0 && !staged.some(({ file }) => file === CHANGELOG)) {
    errors.push(`${CHANGELOG} must be staged with this commit`);
  }
  return errors;
}

/** "<local ref> <its commit> <remote ref> <commit of the remote>"; what was typed as local ref can hold spaces. */
const PUSHED = /^(.*) ([0-9a-f]{40}|[0-9a-f]{64}) ([^ ]+) ([0-9a-f]{40}|[0-9a-f]{64})$/;
/** Git writes an id of zeros for a ref that does not exist. */
const isNone = (oid: string): boolean => /^0+$/.test(oid);

/**
 * Checks what git is about to push. `pushed` is the input of the pre-push hook, one line per ref. Each ref answers for the
 * commits it brings to its remote, whatever branch is out and whatever other remotes have. `remote`: its name or address,
 * when the installed script hands it on. Without `pushed` (run by hand) the current branch is compared with its upstream.
 */
export function prePush(deps: GitHooksDeps, repo: string, pushed?: string, remote?: string): string[] {
  if (pushed === undefined) return currentBranch(deps, repo);
  const known = new Map<string, string | undefined>();
  const run = (...args: string[]) => {
    const key = args.join("\0");
    if (!known.has(key)) known.set(key, deps.git.run(repo, args));
    return known.get(key);
  };
  const remotes = run("remote")?.split("\n").filter(Boolean);
  return pushed.split("\n").filter(Boolean).flatMap((line) => {
    const [, ref, tip, , old] = PUSHED.exec(line) ?? [];
    if (!old) return [`The pushed refs cannot be read: ${line}`];
    if (isNone(tip)) return [];
    const unread = [`${ref}: the outgoing commits cannot be read`];
    // A tag can stand on something else than a commit.
    const kind = run("cat-file", "-t", `${tip}^{}`)?.trim();
    if (kind !== "commit" || !remotes) return kind && remotes ? [] : unread;
    // The commit of the remote can be one that was never fetched: git then names none, which is no failure.
    const there = isNone(old) ? "" : run("rev-list", "--ignore-missing", "--no-walk", old)?.trim();
    if (there === undefined) return unread;
    const base = there ? [old] : [];
    const held = [tip, ...base].map((commit) => run("ls-tree", "--full-tree", "-z", "--name-only", commit, "--", CHANGELOG));
    if (held.includes(undefined)) return unread;
    if (held.every((name) => name === "")) return [];
    // Merged work of others is on the remote already. An older script does not say which remote it is: then the commits have to
    // stand against each of them, and against the old commit alone, so none excuses what another one lacks.
    const places = remotes.filter((name) => remote === undefined || name === remote).map((name) => [`--remotes=${name}`]);
    if (!places.length || (remote === undefined && base.length)) places.push([]);
    for (const place of places) {
      // A merge brings work that has its changelog elsewhere, and that changelog excuses no commit made here.
      const own = (...more: string[]) => run("rev-list", "--no-merges", "--max-count=1", tip, "--not", ...place, ...base, ...more)?.trim();
      const [commits, updates] = [own(), own("--full-history", "--", CHANGELOG)];
      if (commits === undefined || updates === undefined) return unread;
      if (commits !== "" && updates === "") return [`${ref}: outgoing commits do not update ${CHANGELOG}`];
    }
    return [];
  });
}

function currentBranch(deps: GitHooksDeps, repo: string): string[] {
  const { git } = deps;
  if (!deps.exists(deps.paths.join(repo, "CHANGELOG.md"))) {
    return [];
  }
  const upstream = git.run(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?.trim();
  if (!upstream) {
    return [];
  }
  const changed = (git.run(repo, ["diff", "--name-only", `${upstream}..HEAD`]) ?? "").split("\n");
  const ahead = (git.run(repo, ["rev-list", "--count", `${upstream}..HEAD`]) ?? "0").trim();
  return ahead !== "0" && !changed.includes("CHANGELOG.md") ? ["Outgoing commits do not update CHANGELOG.md"] : [];
}
