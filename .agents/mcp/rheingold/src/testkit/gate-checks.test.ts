/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): a started task of two real repositories whose checks are real commands, through the adapter createCheck. `script` is what the check of a repo runs (node code); `until` repeats a call while a check runs, as an agent does. `server` is another server process as the adapter sees it.
 * @depends: features/gates/index.ts, infra/run-command.ts, testkit/gate-tasks.test.ts, testkit/gate-review.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-06a)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as gates from "../features/gates/index.ts";
import { createHasher, createPaths, createRunCommand } from "../infra/index.ts";
import type { RepoCheck } from "../kernel/index.ts";
import { engineer, critic } from "./gate-review.test.ts";
import { agent, INPUT, record, user, workspace } from "./gate-tasks.test.ts";

export const REPOS = ["repos/app", "repos/lib"] as const;
const PASSES = "console.log('all good')";
export const node = (code: string, minutes = 1): RepoCheck => ({ command: [process.execPath, "-e", code], minutes });
export const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export function checked(files: Record<string, string> = {}) {
  const w = workspace();
  const checks: Record<string, RepoCheck> = Object.fromEntries(REPOS.map((repo) => [repo, node(PASSES)]));
  /** Every start of a command: repo and commit it stood on. */
  const ran: string[] = [];
  const errors: string[] = [];
  const paths = createPaths(w.root);
  const real = createRunCommand(dirname(process.execPath), 200);
  const at = (repo: string) => join(w.root, repo);
  const put = (path: string, text = "x\n") => (mkdirSync(dirname(at(path)), { recursive: true }), writeFileSync(at(path), text));
  const commit = (repo: string = REPOS[0], ...paths: string[]): string => {
    git(at(repo), "add", "-A", ...paths);
    git(at(repo), "commit", "-q", "--allow-empty", "-m", "c");
    return git(at(repo), "rev-parse", "HEAD");
  };
  const server = (pid = process.pid, alive: (pid: number) => boolean = () => true, now = () => new Date()): gates.GateDeps => {
    const base = w.boot();
    const check = gates.createCheck({
      checks, files: w.files, places: base.places, paths, hash: createHasher(), clock: { now }, log: { error: (text) => void errors.push(text) }, server: { pid, alive },
      run: (words, cwd, ms, started) => (ran.push(`${paths.relative(w.root, cwd)} ${git(cwd, "rev-parse", "HEAD")}`), real(words, cwd, ms, started))
    });
    return { ...base, check, last: gates.createKeptCheck({ files: w.files, paths, hash: createHasher(), store: base.store }) };
  };
  const task = () => JSON.parse(w.read()) as gates.TaskRecord;
  const submit = (deps = server()) => gates.requestMove(deps, { task: "EDT-06", to: "review", revision: task().revision }, engineer);
  const verdict = (deps = server(), over: Partial<gates.ReviewInput> = {}) => gates.submitReview(deps, { task: "EDT-06", revision: task().revision, verdict: "pass", commits: task().history.at(-1)?.review?.commits ?? {}, findings: [], rulings: [], ...over }, critic);
  const fix = (id: string, commit: string) => gates.submitFix(server(), { task: "EDT-06", revision: task().revision, fixes: [{ id, commit }] }, engineer);
  /** As the hook has it: no command runs. */
  const hook = (): gates.GateDeps => ({ ...w.boot(), check: gates.createKeptCheck({ files: w.files, paths, hash: createHasher(), store: w.boot().store }) });
  const until = async <T extends { ok: boolean }>(call: () => T): Promise<T> => {
    for (let i = 0; i < 400; i += 1) {
      const out = call();
      if (!("code" in out && out.code === "check-running")) return out;
      await new Promise((done) => setTimeout(done, 25));
    }
    throw new Error("the check never ended");
  };
  /** Every started check has left its outcome. */
  const ended = async (): Promise<void> => {
    const dir = join(w.root, ".agents/gates/checks");
    for (let i = 0; i < 400; i += 1) {
      if (readdirSync(dir).every((name) => "outcome" in JSON.parse(readFileSync(join(dir, name), "utf8")))) return;
      await new Promise((done) => setTimeout(done, 25));
    }
    throw new Error("the check never ended");
  };
  for (const repo of REPOS) put(`${repo}/name.txt`, repo);
  for (const [path, text] of Object.entries(files)) put(path, text);
  const bases = Object.fromEntries(REPOS.map((repo) => [repo, commit(repo)]));
  gates.openTask(server(), INPUT, agent("planner"));
  record(gates.approveTask(server(), "EDT-06", user));
  record(gates.requestMove(server(), { task: "EDT-06", to: "implementing", revision: 2 }, engineer));
  return { ...w, checks, ran, errors, put, commit, server, task, submit, verdict, fix, hook, until, ended, bases, at };
}
