/*
 * ---metadata---
 * type: test
 * @description: REL-06 at its edges (review 1): odd folders, a git environment of another repository, two installations at once, hooks that ask for their name, links and programs, paths that mean something to a shell, and what counts as ours.
 * @depends: features/git-hooks/index.ts, infra/index.ts, hook.ts, testkit/pushed-repo.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-06 review 1)
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hookScript, installGitHooks, judgeHook } from "./features/git-hooks/index.ts";
import { createGit } from "./infra/index.ts";
import { repo } from "./testkit/pushed-repo.test.ts";

const ENTRY = join(import.meta.dirname, "hook.ts");
const install = (dir: string, node = process.execPath, entry = ENTRY) => installGitHooks(createGit(), dir, node, entry);
const temp = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `rel06-${name}-`)));
const script = (path: string, text: string, mode = 0o755) => {
  writeFileSync(path, text);
  chmodSync(path, mode);
};
/** A repository with an empty hooks folder. */
const bare = () => {
  const r = repo();
  const hooks = join(r.dir, ".git/hooks");
  rmSync(hooks, { recursive: true });
  mkdirSync(hooks);
  return { ...r, hooks };
};

test("AC1: a path through a link leads where it leads git (F1)", () => {
  const r = bare();
  const shared = temp("shared");
  for (const name of ["tools", "hooks"]) mkdirSync(join(shared, name));
  symlinkSync(join(shared, "tools"), join(r.dir, "link"));
  r.git("config", "core.hooksPath", "link/../hooks");
  install(r.dir);
  assert.deepEqual([readdirSync(join(shared, "hooks")), existsSync(join(r.dir, "hooks"))], [["pre-commit", "pre-push"], false]);
});

test("AC1: the environment of another repository leads nowhere else (F2)", () => {
  const [a, b] = [bare(), bare()];
  const env = { ...process.env, GIT_DIR: join(a.dir, ".git"), GIT_WORK_TREE: a.dir };
  const out = spawnSync(process.execPath, ["--experimental-strip-types", ENTRY, "git", "install", b.dir], { encoding: "utf8", env });
  assert.equal(out.stdout, `installed: ${b.dir}\n`, out.stderr);
  assert.deepEqual([readdirSync(a.hooks), readdirSync(b.hooks)], [[], ["pre-commit", "pre-push"]]);
});

test("AC1 negative: a hooks folder named in the environment is no folder of the repository (review 2 F13)", () => {
  const r = bare();
  const env = { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: temp("other") };
  const out = spawnSync(process.execPath, ["--experimental-strip-types", ENTRY, "git", "install", r.dir], { encoding: "utf8", env });
  assert.match(out.stderr, /is set for all repositories \(command setting core\.hooksPath\)/);
  assert.deepEqual(readdirSync(r.hooks), []);
});

test("AC2: a kept link leads through other links as before, and never over a hook that is replaced (review 2 F14, F15)", () => {
  const r = bare();
  const shared = temp("shared");
  mkdirSync(join(shared, "tools"));
  script(join(shared, "check"), "#!/bin/sh\nexit 7\n");
  script(join(r.hooks, "check"), "#!/bin/sh\nexit 7\n", 0o644);
  symlinkSync(join(shared, "tools"), join(r.hooks, "link"));
  symlinkSync("link/../check", join(r.hooks, "pre-push"));
  install(r.dir);
  assert.equal(spawnSync(join(r.hooks, "pre-push"), [], { cwd: r.dir, input: "" }).status, 7);
  for (const over of ["pre-push", "../hooks/middle"]) {
    const l = bare();
    script(join(l.hooks, "pre-push"), "#!/bin/sh\nexit 0\n");
    symlinkSync("pre-push", join(l.hooks, "middle"));
    symlinkSync(over, join(l.hooks, "pre-commit"));
    assert.throws(() => install(l.dir), /pre-commit: it is a link to another hook that is replaced too/, over);
    assert.deepEqual(readdirSync(l.hooks), ["middle", "pre-commit", "pre-push"]);
  }
});

test("AC2: a kept hook stays open to everybody who could run it (review 2 F16)", () => {
  const r = bare();
  chmodSync(r.hooks, 0o755);
  script(join(r.hooks, "pre-push"), "#!/bin/sh\nexit 7\n");
  const old = process.umask(0o077);
  try {
    install(r.dir);
  } finally {
    process.umask(old);
  }
  const mode = (path: string) => lstatSync(join(r.hooks, path)).mode & 0o777;
  assert.deepEqual(["before-rheingold", "before-rheingold/pre-push", "pre-push"].map(mode), [0o755, 0o755, 0o755]);
});

test("AC1 negative: every file has to be ignored in a folder of the repository (F3)", () => {
  const r = bare();
  r.git("config", "core.hooksPath", "tools");
  for (const [ignored, fine] of [["/tools/x\n", false], ["/tools/pre-*\n", false], ["/tools/*\n", true]] as const) {
    writeFileSync(join(r.dir, ".gitignore"), ignored);
    if (fine) install(r.dir);
    else assert.throws(() => install(r.dir), /is part of the repository/, ignored);
  }
  // Ignored, but in the repository all the same.
  r.git("add", "-f", "tools/pre-push");
  assert.throws(() => install(r.dir), /is part of the repository/);
});

test("AC2: installations at the same time keep the earlier hook (F4)", async () => {
  const text = "#!/bin/sh\nexit 0\n";
  for (let round = 0; round < 3; round++) {
    const r = bare();
    script(join(r.hooks, "pre-push"), text, 0o700);
    await Promise.all(Array.from({ length: 5 }, () => new Promise((done) => spawn(process.execPath, ["--experimental-strip-types", ENTRY, "git", "install", r.dir], { stdio: "ignore" }).on("close", done))));
    assert.equal(readFileSync(join(r.hooks, "before-rheingold/pre-push"), "utf8"), text);
    assert.equal(judgeHook("pre-push", readFileSync(join(r.hooks, "pre-push"), "utf8"), ENTRY), "own");
    assert.deepEqual(readdirSync(r.hooks), ["before-rheingold", "pre-commit", "pre-push"], "no temporary folder is left");
  }
});

test("AC2 negative: a kept hook git did not run is not brought to life (F5)", () => {
  const before = "#!/bin/sh\n# ---metadata---\n# description: Installed by rheingold. Runs the workspace git checks.\n# ---end-metadata---\n";
  for (const text of [undefined, `${before}exec "/n" --experimental-strip-types "/x/mcp/rheingold/src/hook.ts" git pre-push "$(git rev-parse --show-toplevel)"\n`]) {
    const r = bare();
    mkdirSync(join(r.hooks, "before-rheingold"));
    script(join(r.hooks, "before-rheingold/pre-push"), "#!/bin/sh\nexit 7\n");
    if (text) script(join(r.hooks, "pre-push"), text);
    assert.throws(() => install(r.dir), /before-rheingold\/pre-push is there from before/);
    assert.equal(existsSync(join(r.hooks, "pre-commit")), false);
  }
});

test("AC2: ours is what this program wrote, to the letter (F6)", () => {
  const [entry, now] = ["/x/mcp/rheingold/src/hook.ts", "/now/hook.ts"];
  const ours = hookScript("/n", entry, "pre-push");
  assert.equal(judgeHook("pre-push", ours, now), "own");
  assert.equal(judgeHook("pre-push", hookScript('/a "b" $HOME/`c`\\d', now, "pre-push"), now), "own");
  const changed = [ours.replace(entry, "/company/policy.ts"), ours.replace(entry, "/company/policy/hook.ts"), ours.split("\n").filter((_line, i) => i !== 4).join("\n"), ours.replace("exit $?", "exit 0"), `${ours}\n`, ours.replaceAll("pre-push", "pre-commit")];
  for (const text of changed) assert.deepEqual(judgeHook("pre-push", text, now), { refuse: "the hook of rheingold was changed by hand; move the change to a hook of its own" }, text);
});

test("AC2: a kept hook keeps its name; a link and its target stay as they are (F7)", () => {
  const r = bare();
  const seen = join(temp("seen"), "name");
  mkdirSync(join(r.dir, "own"));
  // Asks for its name in a way no text search finds.
  script(join(r.dir, "own/check"), `#!/usr/bin/env python3\nimport sys\nfrom pathlib import Path\nname = Path(vars(sys)["ar" + "gv"][0]).name\nPath("${seen}").write_text(name)\nraise SystemExit(7 if name == "pre-push" else 0)\n`);
  symlinkSync("../../own/check", join(r.hooks, "pre-push"));
  install(r.dir);
  assert.equal(lstatSync(join(r.hooks, "before-rheingold/pre-push")).isSymbolicLink(), true);
  const out = spawnSync(join(r.hooks, "pre-push"), ["origin", "x"], { cwd: r.dir, input: "" });
  assert.deepEqual([out.status, readFileSync(seen, "utf8")], [7, "pre-push"]);
  for (const text of ["#!/usr/bin/env python3\nimport sys\nprint(sys.argv[ 0 ])\n", "#!/usr/bin/env node\nconsole.log(process.argv [1])\n"]) assert.notEqual(judgeHook("pre-push", text, ENTRY), "earlier", text);
  assert.equal(judgeHook("pre-push", '#!/bin/sh\ngit lfs pre-push "$@"\n', ENTRY), "earlier");
});

test("AC2: paths that mean something to a shell are only paths; both checks read the same input (F8, F10)", () => {
  const r = bare();
  const odd = join(temp("odd"), "a \"b\" $HOME `c` 'd'"); // node itself loads no module behind a backslash
  mkdirSync(odd);
  symlinkSync(process.execPath, join(odd, "node"));
  writeFileSync(join(odd, "hook.ts"), `import { readFileSync, writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(join(odd, "ours"))}, JSON.stringify([process.argv.slice(2), readFileSync(0, "utf8")]));\n`);
  script(join(r.hooks, "pre-push"), `#!/bin/sh\n{ printf "%s|" "$@"; cat; } > '${join(r.dir, "theirs")}'\n`);
  install(r.dir, join(odd, "node"), join(odd, "hook.ts"));
  for (const input of [`refs/heads/a ${"1".repeat(40)} refs/heads/a ${"0".repeat(40)}\nrefs/heads/b ${"2".repeat(40)} refs/heads/b ${"0".repeat(40)}\n`, "", "no line end"]) {
    const out = spawnSync(join(r.hooks, "pre-push"), ["my remote", "a $b"], { cwd: r.dir, input, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(odd, "ours"), "utf8")), [["git", "pre-push", realpathSync.native(r.dir), "my remote", "a $b"], input]);
    assert.equal(readFileSync(join(r.dir, "theirs"), "utf8"), `my remote|a $b|${input}`);
  }
});

test("AC2: the scripts of before are ours and are replaced, not kept", () => {
  const r = bare();
  const head = "#!/bin/sh\n# ---metadata---\n# description: Installed by rheingold. Runs the workspace git checks.\n# ---end-metadata---\n";
  for (const [name, end] of [["pre-commit", ""], ["pre-push", ' "$@"']]) script(join(r.hooks, name), `${head}exec "/old/node" --experimental-strip-types "/old/mcp/rheingold/src/hook.ts" git ${name} "$(git rev-parse --show-toplevel)"${end}\n`);
  install(r.dir);
  assert.deepEqual(readdirSync(r.hooks), ["pre-commit", "pre-push"]);
  assert.equal(readFileSync(join(r.hooks, "pre-push"), "utf8"), hookScript(process.execPath, ENTRY, "pre-push"));
});
