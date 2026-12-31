/*
 * ---metadata---
 * type: test
 * @description: REL-05 at its edges (review 1): several remotes, a git that fails for one question, odd ref names, the index instead of the work tree, links that become files, an old path used again, other line ends.
 * @depends: features/git-hooks/index.ts, infra/index.ts, kernel/index.ts, testkit/pushed-repo.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-05 review 1)
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { preCommit, prePush, type GitHooksDeps } from "./features/git-hooks/index.ts";
import { createGit, createPaths } from "./infra/index.ts";
import { blockedChars, newBlockedLines, type Git } from "./kernel/index.ts";
import { refused, repo, run } from "./testkit/pushed-repo.test.ts";

const S = "\u015f";
const HEAD = "// ---metadata---\n// type: app-source\n";
const log = (dir: string) => appendFileSync(join(dir, "CHANGELOG.md"), "more\n");
/** The checks over a git that fails for the calls `fails` picks. */
const over = (dir: string, fails: (args: string[]) => boolean): GitHooksDeps => {
  const git = createGit();
  return { git: { ...git, run: (at, args) => (fails(args) ? undefined : git.run(at, args)) }, paths: createPaths(dir), exists: () => true, blocked: blockedChars("turkish") };
};

test("AC1 negative: what another remote already has excuses nothing (F1)", () => {
  const r = repo();
  const backup = mkdtempSync(join(tmpdir(), "rel05-backup-"));
  assert.equal(run(backup, "init", "-q", "--bare", "-b", "main").ok, true);
  r.git("remote", "add", "backup", backup);
  r.commit("a.ts");
  r.git("push", "-q", "--no-verify", "backup", "main");
  r.git("branch", "fresh");
  // As the scripts are installed today, and as they are written from now on.
  const script = join(r.dir, ".git/hooks/pre-push");
  for (const text of [readFileSync(script, "utf8").replace(' "$@"', ""), readFileSync(script, "utf8")]) {
    writeFileSync(script, text);
    refused(r.push("origin", "main"), /refs\/heads\/main: outgoing commits do not update/);
    refused(r.push("origin", "fresh"), /refs\/heads\/fresh: outgoing commits do not update/);
  }
  // The remembered origin/main is old, and only a branch of backup stands on the old commit (review 2 F1).
  r.commit("CHANGELOG.md");
  r.git("push", "-q", "--no-verify", "origin", "main");
  r.git("push", "-q", "--no-verify", "backup", "main");
  r.commit("a.ts");
  r.git("push", "-q", "--no-verify", "backup", "main:other");
  r.git("update-ref", "refs/remotes/origin/main", "main~3");
  const old = readFileSync(script, "utf8").replace(' "$@"', "");
  for (const text of [old, readFileSync(script, "utf8")]) {
    writeFileSync(script, text);
    refused(r.push("origin", "main"), /refs\/heads\/main: outgoing commits do not update/);
  }
  // Once the script names the remote, a branch origin has already needs nothing more, whatever backup lacks.
  const named = `${old.trimEnd()} "$@"\n`;
  writeFileSync(script, named);
  r.git("push", "-q", "--no-verify", "origin", "main");
  assert.equal(r.push("origin", "main:again").ok, true);
  r.commit("CHANGELOG.md");
  assert.equal(r.push("origin", "main").ok, true);
  assert.equal(r.push("backup", "main").ok, true);
});

test("AC1 negative: every question git cannot answer refuses the push (F2)", () => {
  const r = repo();
  r.commit("a.ts");
  const line = `refs/heads/main ${r.git("rev-parse", "HEAD")} refs/heads/main ${r.git("rev-parse", "HEAD~1")}\n`;
  assert.match(prePush(over(r.dir, () => false), r.dir, line)[0], /do not update/, "control");
  for (const broken of ["remote", "ls-tree", "--no-merges", "--ignore-missing", "-t"]) {
    assert.deepEqual(prePush(over(r.dir, (args) => args.includes(broken)), r.dir, line), ["refs/heads/main: the outgoing commits cannot be read"], broken);
  }
});

test("AC1: ref names are read as git writes them (F3)", () => {
  const r = repo();
  r.commit("a.ts");
  const [tip, none] = [r.git("rev-parse", "HEAD"), "0".repeat(40)];
  const say = (line: string) => prePush(over(r.dir, () => false), r.dir, `${line}\n`)[0];
  assert.match(say(`refs/heads/a\u00a00\u00a0b ${tip} refs/heads/a\u00a00\u00a0b ${none}`), /a\u00a00\u00a0b: outgoing commits do not update/);
  assert.match(say(`:/fix the bug ${tip} refs/heads/x ${none}`), /outgoing commits do not update/);
  for (const line of [`refs/heads/x 0 refs/heads/x ${none}`, `refs/heads/x ${tip} refs/heads/x`, `refs/heads/x ${tip} refs/heads/x ${none.slice(1)}`]) assert.match(say(line), /pushed refs cannot be read/, line);
  assert.equal(say(`(delete) ${none} refs/heads/x ${tip}`), undefined);
});

test("AC2: the index of the commit decides whether there is a changelog, not the work tree (F4)", () => {
  const r = repo();
  rmSync(join(r.dir, "CHANGELOG.md"));
  writeFileSync(join(r.dir, "b.ts"), HEAD);
  r.git("add", "b.ts");
  refused(run(r.dir, "commit", "-m", "x"), /CHANGELOG\.md must be staged/);
  // A changelog that is only written, in a repository without one; and a commit of named files with its own index.
  r.git("rm", "-q", "--cached", "CHANGELOG.md");
  r.git("commit", "-q", "--no-verify", "-m", "no changelog any more");
  writeFileSync(join(r.dir, "CHANGELOG.md"), "---\nnew\n");
  writeFileSync(join(r.dir, "c.ts"), HEAD);
  r.git("add", "c.ts");
  assert.equal(run(r.dir, "commit", "-m", "x").ok, true);
  r.git("add", "CHANGELOG.md");
  r.git("commit", "-q", "-m", "changelog");
  log(r.dir);
  appendFileSync(join(r.dir, "c.ts"), "const c = 1;\n");
  r.git("add", "-A");
  refused(run(r.dir, "commit", "-m", "x", "c.ts"), /CHANGELOG\.md must be staged/);
  assert.equal(run(r.dir, "commit", "-m", "x", "c.ts", "CHANGELOG.md").ok, true);
});

test("AC2 negative: a file that cannot be read is refused by name (F5)", () => {
  const r = repo();
  appendFileSync(join(r.dir, "a.ts"), `// ${S}\n`);
  log(r.dir);
  r.git("add", "-A");
  assert.deepEqual(preCommit(over(r.dir, () => false), r.dir), ["Turkish characters added in a.ts"], "control");
  const ids = r.git("diff", "--cached", "--raw", "--no-abbrev", "--", "a.ts").split(" ");
  for (const lost of [ids[2], ids[3]]) assert.deepEqual(preCommit(over(r.dir, (args) => args.includes(lost)), r.dir), ["a.ts cannot be read"], lost);
  for (const lost of ["diff", "ls-files"]) assert.deepEqual(preCommit(over(r.dir, (args) => args.includes(lost)), r.dir), ["The staged changes cannot be read"], lost);
});

test("AC2 negative: a file name that reads like a place in git is read as the file it is (review 2 F11)", { skip: "needs the private workspace" }, () => {
  const r = repo();
  writeFileSync(join(r.dir, "safe.ts"), HEAD);
  log(r.dir);
  assert.equal(r.staged().ok, true);
  writeFileSync(join(r.dir, "0:safe.ts"), `// ${S}\n`);
  log(r.dir);
  refused(r.staged(), /Turkish characters added in 0:safe\.ts/);
});

test("AC2: a link that becomes a file is a new file, a link itself has no content to check (F6)", { skip: "needs the private workspace" }, () => {
  const r = repo();
  symlinkSync("a.ts", join(r.dir, "link.ts"));
  log(r.dir);
  assert.equal(r.staged().ok, true);
  rmSync(join(r.dir, "link.ts"));
  writeFileSync(join(r.dir, "link.ts"), `const x = "${S}";\n`);
  log(r.dir);
  const out = r.staged();
  refused(out, /Turkish characters added in link\.ts/);
  refused(out, /Missing metadata header in link\.ts/);
});

test("AC2 negative: one old file excuses one new one (F7)", () => {
  const raw = ":100644 100644 1 1 R100\0old.ts\0new.ts\0:000000 100644 0 1 A\0old.ts\0:100644 100644 1 1 C100\0old.ts\0copy.ts\0";
  const git: Git = { run: (_repo, args) => (args[0] === "diff" ? raw : args[0] === "ls-files" ? "" : `// ${S}ey\n`), installHook: () => {} };
  assert.deepEqual(preCommit({ git, paths: createPaths("/r"), exists: () => false, blocked: blockedChars("turkish") }, "/r"), [
    "Turkish characters added in old.ts", "Missing metadata header in old.ts", "Turkish characters added in copy.ts", "Missing metadata header in copy.ts"
  ]);
});

test("AC2: a commit that only moves a submodule needs its changelog", () => {
  const r = repo();
  const sub = repo();
  r.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", sub.dir, "sub");
  r.git("commit", "-q", "--no-verify", "-m", "sub");
  r.git("config", "diff.ignoreSubmodules", "all");
  run(join(r.dir, "sub"), "commit", "-q", "--allow-empty", "--no-verify", "-m", "next");
  r.git("add", "sub");
  refused(run(r.dir, "commit", "-m", "x"), /CHANGELOG\.md must be staged/);
});

test("AC3: another line end makes no new line (F9)", () => {
  const turkish = blockedChars("turkish");
  assert.deepEqual(newBlockedLines(turkish, `${S}ey\r\nplain\r\n`, `${S}ey\nchanged\n`), []);
  assert.deepEqual(newBlockedLines(turkish, `${S}ey\n`, `${S}ey\r\n${S}ey\r\n`), [`${S}ey\r`]);
});
