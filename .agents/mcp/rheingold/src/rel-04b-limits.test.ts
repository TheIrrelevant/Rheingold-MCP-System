/*
 * ---metadata---
 * type: test
 * @description: REL-04 AC2 and AC3 at their limits (review 2 of REL-04b): work of others after the session's, old commits on other branches, calls without an id in two repositories, more changed files than are read, a git that fails for a moment, many folders in one command.
 * @depends: testkit/session-repos.test.ts, infra/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-04b review 2)
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { createGit } from "./infra/index.ts";
import type { Git } from "./kernel/index.ts";
import { edit, git, HEAD, workspace } from "./testkit/session-repos.test.ts";

/** Git that fails for the calls `fails` picks. */
const flaky = () => {
  const real = createGit();
  const gate: { fails: (args: string[]) => boolean } = { fails: () => false };
  const port: Git = { ...real, run: (repo, args, ms) => (gate.fails(args) ? undefined : real.run(repo, args, ms)) };
  return { gate, port };
};

test("AC3 negative: a file others changed after the session is not asked for (F14)", () => {
  const w = workspace();
  w.shell("cd app", () => edit(w.at("app/a.ts")));
  assert.match(w.open(), /a\.ts$/);
  writeFileSync(w.at("app/a.ts"), `${HEAD}export const other = 1;\n`);
  assert.equal(w.open(), "");
});

test("AC3 negative: older commits on another branch are not the session's, whatever file or second they are of (F15, F16)", () => {
  const w = workspace();
  const app = w.at("app");
  git(app, "switch", "-qc", "feature");
  edit(w.at("app/a.ts"));
  git(app, "commit", "-qam", "older, not pushed");
  git(app, "switch", "-q", "main");
  w.shell("cd app && git status", () => {});
  assert.deepEqual([w.repos(), w.commits("app")], [[], 0]);
  w.shell("cd app", () => edit(w.at("app/a.ts")));
  assert.match(w.open(), /^- .*app: uncommitted changes of this session: a\.ts$/);
  // The session's own commit there is named with its branch, not with the upstream of the one that is out (F17).
  w.shell("cd app && ./x", () => {
    git(app, "commit", "-qam", "mine");
    git(app, "switch", "-qc", "other");
  });
  assert.equal(w.commits("app"), 1);
  assert.match(w.open(), /^- .*app: commits not pushed: [0-9a-f]{7} \(main -> origin\/main; other, no upstream branch; push with -u\)$/);
});

test("AC2, AC3: calls without an id in two repositories are told apart (F18)", () => {
  const w = workspace();
  w.pre("cd app && ls", "none");
  const bare = (name: string, command: string) => {
    const { tool_use_id: _none, ...event } = w.event(name, "Bash", { command }) as Record<string, unknown>;
    return w.engine(event);
  };
  bare("PreToolUse", "cd app && ls");
  bare("PreToolUse", "cd lib && generate");
  bare("PostToolUse", "cd app && ls");
  edit(w.at("lib/a.ts"));
  bare("PostToolUse", "cd lib && generate");
  assert.deepEqual([w.files("app"), w.files("lib")], [[], ["a.ts"]]);
});

test("AC3 negative: crossing the number of files that are read makes no old change the session's (F19)", () => {
  const w = workspace();
  mkdirSync(w.at("app/many"));
  for (let i = 0; i < 996; i++) writeFileSync(w.at(`app/many/${i}`), "x");
  edit(w.at("app/b.ts"));
  w.shell("cd app", () => {
    for (let i = 0; i < 10; i++) writeFileSync(w.at(`app/many/new${i}`), "x");
  });
  assert.equal(w.files("app").length, 10);
  assert.match(w.open(), /many\/new0/, "read as it was written down");
  w.shell("cd app", () => appendFileSync(w.at("app/b.ts"), "// mine\n"));
  assert.equal(w.files("app").length, 11);
  // Back below it.
  w.shell("cd app", () => {
    for (let i = 0; i < 300; i++) rmSync(w.at(`app/many/${i}`));
  });
  assert.equal(w.files("app").length, 11);
  assert.match(w.open(), /changes of others too in b\.ts/);
});

test("AC2, AC3: a git that fails for a moment loses nothing (F7, F20)", () => {
  const { gate, port } = flaky();
  const w = workspace({}, { git: port });
  const write = (name: string) => w.engine(w.event(name, "Write", { file_path: w.at("app/a.ts"), content: HEAD }));
  write("PreToolUse");
  edit(w.at("app/a.ts"));
  gate.fails = (args) => args[0] === "status";
  assert.match(write("PostToolUse").failed?.[0].message ?? "", /git could not tell the state of .*app/);
  assert.match(w.open(), /app: a written file could not be compared, git failed/);
  gate.fails = () => false;
  assert.match(w.end(), /Perhaps also[^.]*app \(a\.ts\)/, "compared as soon as git answers");
  // Only a commit, and the question for new commits fails.
  w.pre("cd lib && git commit");
  git(w.at("lib"), "commit", "-q", "--allow-empty", "-m", "mine");
  gate.fails = (args) => args[0] === "rev-list";
  assert.match(w.post("cd lib && git commit").failed?.[0].message ?? "", /lib/);
  assert.match(w.open(), /lib: the changes of a command could not be compared/);
  gate.fails = () => false;
  assert.match(w.open(), /lib: commits not pushed: [0-9a-f]{7} \(main -> origin\/main\)/);
});

test("AC3: every folder a command names is looked at, or named when there is no time (F22)", () => {
  const { gate, port } = flaky();
  let slow = false;
  const w = workspace({}, { git: { ...port, run: (repo, args, ms) => {
    // One call uses up the whole time of the event.
    if (slow && args[0] === "status") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3600);
    return gate.fails(args) ? undefined : port.run(repo, args, ms);
  } } });
  for (const name of ["1", "2", "3", "4", "5", "6", "7"]) mkdirSync(w.at(name));
  const command = `${["1", "2", "3", "4", "5", "6", "7"].map((name) => `git -C ${name} status`).join("; ")}; git -C app commit -am x`;
  w.shell(command, () => (edit(w.at("app/a.ts")), git(w.at("app"), "commit", "-qam", "x")));
  assert.equal(w.commits("app"), 1);
  slow = true;
  const out = w.pre("cd app && git -C ../lib commit -am x");
  assert.equal(out.kind === "verdict" && out.verdict.allow, true, "never a denial");
  slow = false;
  assert.match(out.failed?.[0].message ?? "", /git could not tell the state of .*lib/);
  assert.match(w.end(), /Perhaps also[^\n]*lib/);
});

test("AC3: what is done and pushed, or taken back, is no work of the end any more (F21)", () => {
  const w = workspace();
  w.shell("cd app", () => writeFileSync(w.at("app/tmp"), "x"));
  w.shell("cd app", () => rmSync(w.at("app/tmp")));
  w.shell("cd lib && git commit && git push", () => {
    edit(w.at("lib/a.ts"));
    git(w.at("lib"), "commit", "-qam", "x");
    git(w.at("lib"), "push", "-q");
  });
  assert.match(w.end(), /written this session: none recorded\. *\n/);
  assert.equal(w.open(), "");
});
