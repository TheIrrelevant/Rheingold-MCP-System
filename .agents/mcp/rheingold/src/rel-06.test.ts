/*
 * ---metadata---
 * type: test
 * @description: REL-06 on real repositories (audit H4): the hooks go where git runs them (AC1), and a hook that was there runs first, once, with the same input and its own say (AC2). What stands against an installation is named and changes nothing.
 * @depends: features/git-hooks/index.ts, infra/index.ts, hook.ts, testkit/pushed-repo.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-06)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hookScript, installGitHooks } from "./features/git-hooks/index.ts";
import { createGit } from "./infra/index.ts";
import { refused, repo, run } from "./testkit/pushed-repo.test.ts";

const ENTRY = join(import.meta.dirname, "hook.ts");
const install = (dir: string) => installGitHooks(createGit(), dir, process.execPath, ENTRY);
const temp = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `rel06-${name}-`)));
/** Name, permissions and text of everything in a folder. */
const picture = (folder: string) => (readdirSync(folder, { recursive: true }) as string[]).sort().map((name) => {
  const { mode } = lstatSync(join(folder, name));
  return [name, mode, statSync(join(folder, name)).isFile() ? readFileSync(join(folder, name), "utf8") : ""];
});
const script = (path: string, text: string, mode = 0o755) => {
  writeFileSync(path, text);
  chmodSync(path, mode);
};
/** A repository whose hooks are all gone. */
const bare = () => {
  const r = repo();
  rmSync(join(r.dir, ".git/hooks"), { recursive: true });
  return { ...r, hooks: join(r.dir, ".git/hooks") };
};

test("AC1: linked worktree with custom path", () => {
  const r = bare();
  const [custom, linked] = [join(temp("custom"), "hooks"), join(temp("linked"), "tree")];
  r.git("config", "core.hooksPath", custom);
  r.git("worktree", "add", "-q", "-b", "side", linked);
  install(linked);
  assert.deepEqual(readdirSync(custom), ["pre-commit", "pre-push"]);
  assert.equal(statSync(join(custom, "pre-push")).mode & 0o777, 0o755);
  assert.equal(existsSync(r.hooks), false);
  // Git runs them, in the linked tree and for its own files.
  writeFileSync(join(linked, "bare.ts"), "const x = 1;\n");
  run(linked, "add", "-A");
  refused(run(linked, "commit", "-m", "x"), /Missing metadata header in bare\.ts[\s\S]*CHANGELOG\.md must be staged/);
});

test("AC1: a linked worktree without a setting uses the hooks of its repository; a sub folder and an ignored folder work", () => {
  const r = bare();
  const linked = join(temp("linked"), "tree");
  r.git("worktree", "add", "-q", "-b", "side", linked);
  install(linked);
  assert.deepEqual(readdirSync(r.hooks), ["pre-commit", "pre-push"]);
  mkdirSync(join(r.dir, "deep"));
  writeFileSync(join(r.dir, ".gitignore"), "/.hooks/\n");
  r.git("config", "core.hooksPath", ".hooks");
  install(join(r.dir, "deep"));
  assert.deepEqual(readdirSync(join(r.dir, ".hooks")), ["pre-commit", "pre-push"], "a relative path counts from the top");
});

test("AC1 negative: unwritable target -> diagnostic with prior installation intact", () => {
  const r = bare();
  mkdirSync(r.hooks);
  script(join(r.hooks, "pre-push"), "#!/bin/sh\nexit 0\n", 0o750);
  const before = picture(r.hooks);
  chmodSync(r.hooks, 0o555);
  try {
    assert.throws(() => install(r.dir), /pre-commit cannot be written or read \(EACCES\)\n.*pre-push cannot be written or read \(EACCES\)/);
    assert.deepEqual(picture(r.hooks), before);
  } finally {
    chmodSync(r.hooks, 0o755);
  }
  // The command says it too, goes on with the next repository and fails at the end.
  const good = bare();
  const out = spawnSync(process.execPath, ["--experimental-strip-types", ENTRY, "git", "install", temp("nothing"), good.dir], { encoding: "utf8" });
  assert.match(out.stderr, /^not installed: .*rel06-nothing-.*\n {2}- it is no git work tree/);
  assert.equal(out.stdout, `installed: ${good.dir}\n`);
  assert.equal(out.status, 1);
});

test("AC1 negative: a folder of all repositories or of the repository itself is left alone", () => {
  const r = bare();
  r.git("config", "core.hooksPath", "tools/hooks");
  assert.throws(() => install(r.dir), /tools\/hooks is part of the repository/);
  // The same behind a link in .git.
  r.git("config", "--unset", "core.hooksPath");
  mkdirSync(join(r.dir, "tools"));
  symlinkSync(join(r.dir, "tools"), r.hooks);
  assert.throws(() => install(r.dir), /is part of the repository/);
  const shared = temp("shared");
  const old = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = join(temp("home"), "config");
  try {
    writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[core]\n\thooksPath = ${shared}\n`);
    assert.throws(() => install(r.dir), /is set for all repositories \(global setting core\.hooksPath\)/);
    assert.deepEqual(readdirSync(shared), []);
  } finally {
    if (old === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = old;
  }
});

/** A repository with hooks of somebody else that write down how they were called. */
function occupied(exit = 0) {
  const r = bare();
  mkdirSync(r.hooks);
  const seen = join(temp("seen"), "calls");
  for (const name of ["pre-commit", "pre-push"]) script(join(r.hooks, name), `#!/bin/bash\n{ echo "${name} $*"; cat; echo "."; } >> "${seen}"\nexit ${exit}\n`, 0o751);
  return { ...r, calls: () => (existsSync(seen) ? readFileSync(seen, "utf8") : "") };
}

test("AC2: second install", () => {
  const r = occupied();
  const earlier = readFileSync(join(r.hooks, "pre-push"), "utf8");
  install(r.dir);
  const once = picture(r.hooks);
  assert.deepEqual((install(r.dir), picture(r.hooks)), once);
  assert.deepEqual([readdirSync(r.hooks), readdirSync(join(r.hooks, "before-rheingold"))], [["before-rheingold", "pre-commit", "pre-push"], ["pre-commit", "pre-push"]]);
  assert.equal(readFileSync(join(r.hooks, "before-rheingold/pre-push"), "utf8"), earlier);
  assert.equal(statSync(join(r.hooks, "before-rheingold/pre-push")).mode & 0o777, 0o751);
  // Both checks read the same two refs, each once: the earlier hook writes them down, ours refuses the one that lacks its line.
  r.git("switch", "-qc", "good");
  r.commit("a.ts", "CHANGELOG.md");
  r.git("switch", "-qc", "bad", "main");
  r.commit("a.ts");
  const out = r.push("origin", "good", "bad");
  refused(out, /refs\/heads\/bad: outgoing commits do not update/);
  assert.equal(out.said.match(/outgoing commits do not update/g)?.length, 1);
  assert.doesNotMatch(out.said, /refs\/heads\/good/);
  const refs = ["bad", "good"].map((name) => `refs/heads/${name} ${r.git("rev-parse", name)} refs/heads/${name} ${"0".repeat(40)}`);
  const lines = r.calls().split("\n");
  assert.equal(lines[0], `pre-push origin ${r.remote}`);
  assert.deepEqual([lines.slice(1, -2).sort(), lines.slice(-2)], [refs, [".", ""]]);
  writeFileSync(join(r.dir, "x.ts"), "x\n");
  refused(r.staged(), /Missing metadata header in x\.ts/);
  assert.equal(r.calls().match(/^pre-commit $/gm)?.length, 1);
});

test("AC2 negative: existing hook rejects -> push still rejected", () => {
  const r = occupied(7);
  install(r.dir);
  r.commit("a.ts", "CHANGELOG.md");
  assert.equal(r.push("origin", "main").ok, false);
  assert.equal(run(r.remote, "log", "--oneline", "main").said.trim().split("\n").length, 1);
  for (const [name, args] of [["pre-push", ["origin", "x"]], ["pre-commit", []]] as const) assert.equal(spawnSync(join(r.hooks, name), args, { cwd: r.dir, input: "" }).status, 7, "its own exit code");
  // One that is not executable is no hook for git, and stays none; one that reads nothing is not disturbed by many refs.
  const quiet = occupied();
  chmodSync(join(quiet.hooks, "pre-commit"), 0o644);
  script(join(quiet.hooks, "pre-push"), "#!/bin/sh\nexit 0\n");
  install(quiet.dir);
  quiet.commit("a.ts", "CHANGELOG.md");
  assert.equal(quiet.staged("--allow-empty").ok, true);
  assert.equal(quiet.calls(), "");
  const many = `${`refs/heads/x ${"0".repeat(40)} refs/heads/x ${"1".repeat(40)}\n`.repeat(5000)}the last one\n`;
  const out = spawnSync(join(quiet.hooks, "pre-push"), ["origin", "x"], { cwd: quiet.dir, input: many, encoding: "utf8" });
  assert.match(out.stderr, /cannot be read: the last one/);
  // The refs may also come late.
  const late = spawnSync("/bin/sh", ["-c", `{ sleep 1; printf 'nonsense\\n'; } | "${process.execPath}" --experimental-strip-types "${ENTRY}" git pre-push "$PWD" origin`], { cwd: quiet.dir, encoding: "utf8" });
  assert.match(late.stderr, /The pushed refs cannot be read: nonsense/);
});

test("AC2 negative: a hook that cannot be kept safely is left alone, and so is the other one", () => {
  const ours = hookScript("/n", "/x/mcp/rheingold/src/hook.ts", "pre-push");
  const cases: Array<[string, RegExp]> = [
    [`${ours}echo more\n`, /changed by hand/],
    [ours.replace("kept=", "echo hi\nkept="), /changed by hand/],
    ['#!/bin/sh\n. "$(dirname "$0")/_/husky.sh"\n', /uses its own place/],
    ["#!/usr/bin/env python3\nprint(__file__)\n", /uses its own place/],
    ['#!/bin/sh\nlint && node "/w/hook.ts" git pre-push .\n', /calls the checks of rheingold already/]
  ];
  for (const [text, why] of cases) {
    const r = bare();
    mkdirSync(r.hooks);
    script(join(r.hooks, "pre-push"), text);
    const before = picture(r.hooks);
    assert.throws(() => install(r.dir), why, text);
    assert.deepEqual(picture(r.hooks), before, text);
  }
  // Somebody put a new hook over ours while an earlier one is kept.
  const r = occupied();
  install(r.dir);
  script(join(r.hooks, "pre-push"), "#!/bin/sh\nexit 0\n");
  const before = picture(r.hooks);
  assert.throws(() => install(r.dir), /before-rheingold\/pre-push is there from before, but the hook in use does not run it/);
  assert.deepEqual(picture(r.hooks), before);
});
