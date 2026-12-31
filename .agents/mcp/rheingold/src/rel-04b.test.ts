/*
 * ---metadata---
 * type: test
 * @description: REL-04 AC2 and AC3 on real git repositories (audit H2, S6): a patch is judged as a whole before any effect, only what a tool really changed counts for the session, shell commands included, and the end of the session asks for nothing that was there before or that others changed.
 * @depends: testkit/session-repos.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a call nobody reports is only named (review 1)
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { edit, git, HEAD, workspace } from "./testkit/session-repos.test.ts";

const change = (file: string) => [`*** Update File: ${file}`, "@@", "-export const x = 1;", "+export const x = 2;"];

test("AC2: successful two-repo edit", () => {
  const w = workspace();
  const lines = [...change("app/a.ts"), ...change("lib/a.ts"), ...change("lib/b.ts")];
  const out = w.patch("PreToolUse", lines);
  assert.equal(out.kind === "verdict" && out.verdict.allow, true);
  assert.deepEqual(w.repos(), [], "a permission is no change");
  for (const file of ["app/a.ts", "lib/a.ts", "lib/b.ts"]) edit(w.at(file));
  w.patch("PostToolUse", lines);
  w.patch("PostToolUse", lines);
  assert.deepEqual(w.repos(), ["app", "lib"]);
  assert.deepEqual(w.files("lib"), ["a.ts", "b.ts"]);
  assert.match(w.end(), /Repositories written this session: .*app \(a\.ts\), .*lib \(a\.ts, b\.ts\)/);
});

test("AC2 negative: second file denied or tool fails -> neither repo recorded as successfully changed", () => {
  const w = workspace();
  const denied = [...change("app/a.ts"), "*** Add File: lib/new.ts", "+no header"];
  const out = w.patch("PreToolUse", denied);
  assert.match(out.kind === "verdict" && !out.verdict.allow ? out.verdict.reason : "", /Missing metadata header in .*lib\/new\.ts/);
  assert.equal(w.state().watch, undefined, "nothing of the patch took effect");
  // Allowed, but the tool changes nothing: with or without an answer, on a clean and on a dirty file.
  appendFileSync(w.at("lib/a.ts"), "// before\n");
  const lines = [...change("app/a.ts"), ...change("lib/a.ts")];
  for (const name of ["PostToolUse", "PostToolUseFailure"]) {
    w.patch("PreToolUse", lines);
    w.patch(name, lines);
  }
  w.patch("PreToolUse", lines);
  assert.equal(w.stop(), "");
  assert.deepEqual(w.repos(), []);
  assert.match(w.end(), /written this session: none recorded/);
  // A deletion and an ignored file: the first counts, the second is nothing a commit could hold.
  mkdirSync(w.at("app/out"));
  const write = w.event("PreToolUse", "Write", { file_path: w.at("app/out/x.ts"), content: HEAD });
  w.engine(write);
  writeFileSync(w.at("app/out/x.ts"), HEAD);
  w.engine({ ...write, hook_event_name: "PostToolUse" });
  assert.deepEqual(w.repos(), []);
  w.patch("PreToolUse", ["*** Delete File: lib/b.ts"]);
  rmSync(w.at("lib/b.ts"));
  w.patch("PostToolUse", ["*** Delete File: lib/b.ts"]);
  assert.deepEqual(w.files("lib"), ["b.ts"]);
});

test("AC3: shell changes a clean tracked file", () => {
  const w = workspace();
  w.shell("cd app && sed -i '' s/1/2/ a.ts", () => edit(w.at("app/a.ts")));
  w.shell(`git -C ${w.at("lib")} status; ls`, () => {});
  assert.deepEqual(w.repos(), ["app"], "a command that only reads changes nothing");
  assert.match(w.end(), /app \(a\.ts\)/);
  assert.match(w.open(), /app: uncommitted changes of this session: a\.ts$/);
  w.shell("git -C app commit -qam x", () => git(w.at("app"), "commit", "-qam", "x"));
  assert.match(w.open(), /app: commits not pushed: [0-9a-f]{7} \(main -> origin\/main\)$/);
  git(w.at("app"), "push", "-q");
  assert.equal(w.open(), "");
});

test("AC3 negative: unrelated pre-existing changes -> no automatic staging or demand to commit them", () => {
  const w = workspace();
  edit(w.at("app/b.ts"));
  writeFileSync(w.at("app/draft.ts"), "x");
  edit(w.at("lib/a.ts"));
  git(w.at("lib"), "commit", "-qam", "not pushed before the session");
  edit(w.at("lib/b.ts"));
  w.shell("cd lib; ls; cd ../app", () => {});
  assert.deepEqual(w.repos(), []);
  w.shell("cd app && ./gen", () => edit(w.at("app/a.ts")));
  w.shell("cd lib && ./gen", () => writeFileSync(w.at("lib/new.ts"), HEAD));
  assert.match(w.end(), /leave changes that were there before, or that others made, alone[\s\S]*app \(a\.ts\), .*lib \(new\.ts\)/);
  const open = w.stop();
  assert.match(open, /app: uncommitted changes of this session: a\.ts \(leave alone what is not from it: b\.ts, draft\.ts\)/);
  assert.match(open, /lib: uncommitted changes of this session: new\.ts \(leave/);
  assert.doesNotMatch(open, /not pushed/, "the old commit is not the session's");
  for (const [repo, file] of [["app", "a.ts"], ["lib", "new.ts"]]) w.shell(`git -C ${repo} commit`, () => (git(w.at(repo), "add", file), git(w.at(repo), "commit", "-qm", "x")));
  for (const repo of ["app", "lib"]) git(w.at(repo), "push", "-q");
  assert.equal(w.stop(), "Session end protocol is not finished:\n- session_end has not passed yet\nFinish these steps. If one cannot be done (for example a push is rejected), tell the user why.");
});

test("AC3: a dirty file changed again is the session's; what others change between two commands is not", () => {
  const w = workspace();
  edit(w.at("app/a.ts"));
  edit(w.at("app/b.ts"));
  w.shell("cd app", () => appendFileSync(w.at("app/a.ts"), "// more\n"));
  appendFileSync(w.at("app/b.ts"), "// another session\n");
  w.shell("cd app && ls", () => {});
  assert.deepEqual(w.files("app"), ["a.ts"]);
});

test("AC3: commands that run at the same time, that fail or that never report are all seen", () => {
  const w = workspace();
  w.pre("cd app && one", "1");
  edit(w.at("app/a.ts"));
  w.pre("cd app && two", "2");
  w.post("cd app && one", "1");
  edit(w.at("app/b.ts"));
  w.post("cd app && two", "2");
  assert.deepEqual(w.files("app"), ["a.ts", "b.ts"]);
  assert.deepEqual(w.state().watch?.repos, {});
  w.pre("cd lib && fails", "3");
  edit(w.at("lib/a.ts"));
  w.post("cd lib && fails", "3", "PostToolUseFailure");
  assert.deepEqual(w.files("lib"), ["a.ts"], "seen at once, not only when the turn ends");
  w.pre("cd lib && lost", "4");
  edit(w.at("lib/b.ts"));
  assert.equal(w.stop(), "");
  assert.deepEqual([w.files("lib"), w.state().changes?.[w.at("lib")].unsure], [["a.ts"], ["b.ts"]], "a lost call may be anybody's work");
  assert.equal(w.state().watch, undefined, "a finished turn leaves nothing open");
});

test("AC3: names with spaces, a rename and a new repository are read as git writes them", () => {
  const w = workspace();
  w.shell("cd app", () => {
    git(w.at("app"), "mv", "a.ts", "new name.ts");
    writeFileSync(w.at("app/\u00fc b.ts"), "x");
  });
  assert.deepEqual(w.files("app"), ["a.ts", "new name.ts", "\u00fc b.ts"]);
  mkdirSync(w.at("fresh"));
  git(w.at("fresh"), "init", "-q");
  w.shell("cd fresh", () => writeFileSync(w.at("fresh/x"), "x"));
  w.end();
  assert.match(w.open(), /\n- [^\n]*fresh: uncommitted changes of this session: x$/, "no commit to look for, no error (review 2 F24)");
});

test("AC3: a commit alone counts, and the first commit stays the base of later changes", () => {
  const w = workspace();
  edit(w.at("lib/a.ts"));
  // The user lets the session commit what was already there.
  w.shell("cd app && cd ../lib && git commit -qam x", () => git(w.at("lib"), "commit", "-qam", "x"));
  assert.deepEqual([w.repos(), w.files("lib"), w.commits("lib")], [["lib"], [], 1]);
  w.shell("cd lib", () => edit(w.at("lib/b.ts")));
  w.end();
  assert.match(w.stop(), /lib: uncommitted changes of this session: b\.ts\n.*lib: commits not pushed/);
});

test("AC2, AC3: a child's work is its parent's; a file in a removed folder still has its repository", () => {
  const w = workspace();
  mkdirSync(w.at("app/deep"));
  writeFileSync(w.at("app/deep/c.ts"), HEAD);
  git(w.at("app"), "add", "-A");
  git(w.at("app"), "commit", "-qm", "deep");
  w.patch("PreToolUse", ["*** Delete File: app/deep/c.ts"]);
  rmSync(w.at("app/deep"), { recursive: true });
  w.patch("PostToolUse", ["*** Delete File: app/deep/c.ts"]);
  assert.deepEqual(w.files("app"), ["deep/c.ts"]);
  const child = workspace({ child: true });
  child.shell("cd app", () => edit(child.at("app/a.ts")));
  assert.deepEqual([child.repos(), child.state().watch], [[], undefined]);
});
