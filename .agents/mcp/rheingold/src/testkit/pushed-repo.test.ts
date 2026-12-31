/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): a git repository with a changelog on a pushed main and a local bare remote; commits and pushes run the installed git hooks of rheingold (REL-05).
 * @depends: features/git-hooks/index.ts, infra/index.ts, hook.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, out of rel-05.test.ts (REL-05)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installGitHooks } from "../features/git-hooks/index.ts";
import { createGit } from "../infra/index.ts";

/** Neither the settings of this user nor the git that may run the tests reach the repositories. */
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
export const run = (dir: string, ...args: string[]) => {
  const out = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8", env });
  return { ok: out.status === 0, said: `${out.stdout}${out.stderr}` };
};

/** A repository with a changelog on a pushed main; every push runs the installed hook. */
export function repo() {
  const [dir, remote] = ["rel05-", "rel05-remote-"].map((name) => mkdtempSync(join(tmpdir(), name)));
  const git = (...args: string[]) => {
    const out = run(dir, ...args);
    assert.equal(out.ok, true, `${args.join(" ")}: ${out.said}`);
    return out.said.trim();
  };
  assert.equal(run(remote, "init", "-q", "--bare", "-b", "main").ok, true);
  git("init", "-q", "-b", "main");
  const commit = (file: string, ...files: string[]) => {
    for (const one of [file, ...files]) appendFileSync(join(dir, one), `${Math.random()}\n`);
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", file);
  };
  commit("CHANGELOG.md", "a.ts");
  git("remote", "add", "origin", remote);
  git("push", "-q", "-u", "origin", "main");
  installGitHooks(createGit(), dir, process.execPath, join(import.meta.dirname, "../hook.ts"));
  const staged = (...args: string[]) => {
    git("add", "-A");
    return run(dir, "commit", "-m", "x", ...args);
  };
  // `commit` builds the history a case needs without the check; `staged` commits through the installed hook.
  return { dir, remote, git, commit, staged, push: (...args: string[]) => run(dir, "push", ...args) };
}
export const refused = (out: { ok: boolean; said: string }, why: RegExp) => {
  assert.equal(out.ok, false, out.said);
  assert.match(out.said, why);
};
