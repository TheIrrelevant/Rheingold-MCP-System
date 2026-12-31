/*
 * ---metadata---
 * type: app-source
 * @description: GateStore over SharedFiles: <root>/.agents/gates/<task-id>.json (ADR 0022 D1), read by exact id, never by listing, so temp files and iCloud copies beside a record are no records. Places over Fs, Git and Paths: real paths inside the workspace, repos by their git top level.
 * @layer: data
 * @depends: kernel/ports.ts, kernel/shared-files.ts, features/gates/logic/ports.ts, features/gates/logic/write-rule.ts, kernel/shell-globs.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: Places.patched (APH-01)
 */
import { fits, type Fs, type Git, type Hash, type Paths, type SharedFiles } from "../../kernel/index.ts";
import { RECORDS, type GateStore, type Patch, type Place, type Places } from "./logic/ports.ts";

/** `from` contains `to`, or is it. */
function contains(paths: Paths, from: string, to: string): boolean {
  const rel = paths.relative(from, to);
  return rel !== ".." && !rel.startsWith(`..${paths.sep}`) && !paths.isAbsolute(rel);
}

/** With `hash` it also keeps the task of each session, one file per session id. */
export function createGateStore(files: SharedFiles, paths: Paths, hash?: Hash): GateStore {
  const file = (id: string) => paths.join(RECORDS, `${id}.json`);
  const full = (id: string) => paths.join(paths.root, file(id));
  const note = (session: string) => paths.join(paths.root, RECORDS, "sessions", `${hash?.sha1(session)}.json`);
  const sessions = { read: (session: string) => files.read(note(session)), write: (session: string, text: string) => files.update(note(session), () => text) };
  return { file, read: (id) => files.read(full(id)), update: (id, change) => files.update(full(id), change), ...(hash ? { sessions } : {}) };
}

/** More paths of one glob than this are not looked at. */
const MATCHES = 2000;

/** Reading a whole work tree ends here: it takes well under a second, but a file that iCloud took away can hold git, and the server with it, for good. */
const SLOW = 10_000;

/** A larger file is no source somebody quotes a line from. */
const MOST = 20_000_000;

export function createPlaces(fs: Pick<Fs, "realpath" | "stat" | "digest" | "read" | "list">, git: Pick<Git, "run">, paths: Paths, notes: (repo: string) => readonly string[] = () => []): Places {
  /** The pathspec of the work in a repo: everything but its notes; nothing at all without notes, so git reads as it always did. */
  const work = (repo: string): string[] => (notes(repo).length ? ["--", ".", ...notes(repo).map((dir) => `:(exclude,top,literal)${dir}`)] : []);
  const inside = (real: string): Place | undefined => {
    const root = fs.realpath(paths.root) ?? paths.root;
    return contains(paths, root, real) ? { path: paths.relative(root, real) || "." } : undefined;
  };
  const locate = (typed: string): { real: string } | { problem: string } => {
    const real = typed.trim() ? fs.realpath(paths.resolve(paths.root, typed)) : undefined;
    if (!real) return { problem: `${JSON.stringify(typed)} does not exist` };
    return inside(real) ? { real } : { problem: `${JSON.stringify(typed)} lies outside the workspace` };
  };
  const plan = (typed: string): Place => {
    const at = locate(typed);
    if ("problem" in at) return at;
    return fs.stat(at.real)?.isFile ? (inside(at.real) as Place) : { problem: `${JSON.stringify(typed)} is no file` };
  };
  const repo = (typed: string): Place => {
    const at = locate(typed);
    if ("problem" in at) return at;
    const top = git.run(at.real, ["rev-parse", "--show-toplevel"])?.replace(/\n$/, "");
    const real = top ? fs.realpath(top) : undefined;
    // An inherited GIT_DIR can make git name a repository the folder does not lie in, or the folder itself.
    if (!real || !contains(paths, real, at.real) || !fs.stat(paths.join(real, ".git"))) return { problem: `${JSON.stringify(typed)} is in no git repository` };
    return inside(real) ?? { problem: `${JSON.stringify(typed)} belongs to a repository outside the workspace` };
  };
  /** The part of a path that is there as the disk names it, then the rest as typed. */
  const real = (full: string, entry = false): string => {
    if (entry && paths.dirname(full) !== full) return paths.join(real(paths.dirname(full)), paths.basename(full));
    const rest: string[] = [];
    for (let at = full; ; at = paths.dirname(at)) {
      const found = fs.realpath(at);
      if (found) return paths.join(found, ...rest);
      if (paths.dirname(at) === at) return full;
      rest.unshift(paths.basename(at));
    }
  };
  const owner = (full: string, entry = false): string | undefined => {
    for (let at = entry ? paths.dirname(real(full, true)) : real(full); ; at = paths.dirname(at)) {
      if (fs.stat(paths.join(at, ".git"))) {
        const place = inside(at);
        return place && "path" in place ? place.path : undefined;
      }
      if (paths.dirname(at) === at) return undefined;
    }
  };
  const matches = (full: string): string[] => {
    if (!/[*?[]/.test(full) || full.includes("**")) return [full];
    const found = full.split(paths.sep).slice(1).reduce<string[]>((at, part) =>
      at.flatMap((dir) => (/[*?[]/.test(part) ? fs.list(dir).filter((name) => fits(part.toLowerCase(), name.toLowerCase())).map((name) => paths.join(dir, name)) : [paths.join(dir, part)])).slice(0, MATCHES), [paths.sep]).filter((path) => fs.stat(path));
    return found.length ? found : [full];
  };
  /** The recorded path still names the same place. */
  const same = (place: Place, path: string) => "path" in place && place.path === path;
  /** Git on the recorded repo by its own .git, named, so an inherited GIT_DIR cannot answer for another repository. */
  const own = (path: string, args: string[], ms?: number): string | undefined => {
    const top = paths.resolve(paths.root, path);
    return same(repo(path), path) ? git.run(top, [`--git-dir=${paths.join(top, ".git")}`, ...args], ms) : undefined;
  };
  const commit = (path: string, rev: string) => own(path, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`])?.trim() || undefined;
  /** Git names the files itself. From the top of the disk no repository counts, so the names come out whole; a rename shows its old name only backwards. A patch of git counts from the top of the repo, any other from the folder. */
  const patched = ({ folder, strip, files }: Patch): string[] | undefined => {
    if (!files.length) return undefined;
    const own = owner(folder);
    const bases = new Set([real(folder), own === undefined ? real(folder) : paths.resolve(fs.realpath(paths.root) ?? paths.root, own)]);
    const out: string[] = [];
    for (const base of bases) for (const file of files.flatMap(matches)) for (const way of [[], ["-R"]]) {
      const names = git.run(paths.sep, ["apply", "--numstat", "-z", `-p${strip}`, `--directory=${base.slice(1)}`, ...way, "--", file], SLOW);
      if (names === undefined) return undefined;
      out.push(...names.split("\0").filter(Boolean).map((line) => paths.resolve(paths.sep, line.split("\t").slice(2).join("\t"))));
    }
    return [...new Set(out)];
  };
  return {
    patched,
    plan,
    repo,
    spot: (full, entry) => paths.relative(fs.realpath(paths.root) ?? paths.root, real(full, entry)) || ".",
    exists: (full) => fs.stat(full) !== undefined,
    matches,
    owner,
    tracked: (path, commit, at) => own(path, ["ls-tree", "-r", "--name-only", "-z", commit, ...(at.includes("") ? [] : ["--", ...at])])?.split("\0").filter(Boolean),
    unclean: (path) => own(path, ["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=normal", "--no-renames", "--ignore-submodules=none", ...work(path)], SLOW)?.split("\0").filter(Boolean).map((line) => line.slice(3)),
    changed: (path, from, to) => own(path, ["diff-tree", "-r", "--no-renames", "--name-only", "--diff-filter=DMT", "-z", from, to, ...work(path)], SLOW)?.split("\0").filter(Boolean),
    text: (typed) => {
      const at = plan(typed);
      if ("problem" in at) return at;
      const full = paths.resolve(paths.root, at.path);
      if ((fs.stat(full)?.size ?? 0) > MOST) return { problem: `${JSON.stringify(typed)} is larger than ${MOST / 1_000_000} MB` };
      const text = fs.read(full);
      return text === undefined || text.includes("\0") ? { problem: `${JSON.stringify(typed)} is no readable text file` } : { path: at.path, text };
    },
    digest: (path) => (same(plan(path), path) ? fs.digest(paths.resolve(paths.root, path)) : undefined),
    written: (path) => (same(plan(path), path) ? fs.stat(paths.resolve(paths.root, path))?.mtimeMs : undefined),
    // With notes: the last commit of the work, none in a repo that holds only notes; outside them the files are the same. A merge always counts, it can bring commits nobody reviewed.
    head: (path) => {
      if (!work(path).length) return commit(path, "HEAD");
      const [last, merge] = [[...work(path)], ["--merges", "--topo-order"]].map((more) => own(path, ["rev-list", "--max-count=1", "HEAD", ...more])?.trim());
      if (!last || merge === undefined) return undefined;
      return merge && own(path, ["merge-base", "--is-ancestor", merge, last]) === undefined ? merge : last;
    },
    moves: (path) => own(path, ["rev-list", "--walk-reflogs", "--count", "HEAD"]),
    // Only an id: a branch or HEAD~1 names another commit tomorrow.
    commit: (path, id) => {
      const full = /^[0-9a-f]{7,64}$/.test(id) ? commit(path, id) : undefined;
      // A commit that changes nothing but notes answers no finding; a merge is measured by what it brings to its first parent.
      return full && work(path).length && !own(path, ["diff-tree", "-r", "--diff-merges=first-parent", "--root", "--no-commit-id", "--name-only", full, ...work(path)], SLOW)?.trim() ? undefined : full;
    },
    descends: (path, from, to) => [from, to].every((id) => /^[0-9a-f]{40,64}$/.test(id)) && own(path, ["merge-base", "--is-ancestor", from, to]) !== undefined
  };
}
