/*
 * ---metadata---
 * type: test
 * @description: REL-04 AC2 and AC3, whose work a change is (review 1 of REL-04b): changes taken back or committed, commits by themselves, contents instead of times, failed and unnamed calls, git errors, the folder of a command, notebooks, records of an older version.
 * @depends: testkit/session-repos.test.ts, testkit/hooks/session-gate.test.ts, features/session/index.ts, infra/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-04b review 1)
 */
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, readFileSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { writeState } from "./testkit/hooks/session-gate.test.ts";
import { edit, git, HEAD, workspace } from "./testkit/session-repos.test.ts";

const write = (w: ReturnType<typeof workspace>, path: string, change: () => void, after = "PostToolUse", more: object = {}) => {
  w.engine({ ...w.event("PreToolUse", "Write", { file_path: path, content: HEAD }) });
  change();
  w.engine({ ...w.event(after, "Write", { file_path: path, content: HEAD }), ...more });
};

test("AC3: a change taken back or committed is closed, older edits in the file stay the user's (F3)", () => {
  const w = workspace();
  const a = w.at("app/a.ts");
  edit(a);
  const users = readFileSync(a, "utf8");
  w.shell("cd app", () => appendFileSync(a, "// mine\n"));
  assert.deepEqual(w.files("app"), ["a.ts"]);
  w.end();
  assert.match(w.open(), /a\.ts \(changes of others too in a\.ts: commit only this session's part\)/);
  w.shell("cd app", () => writeFileSync(a, users));
  assert.deepEqual(w.files("app"), []);
  assert.equal(w.open(), "");
  // The user commits and pushes both parts outside the session.
  w.shell("cd app", () => appendFileSync(a, "// mine\n"));
  git(w.at("app"), "commit", "-qam", "both");
  git(w.at("app"), "push", "-q");
  writeFileSync(w.at("app/draft.ts"), "somebody's");
  assert.equal(w.open(), "");
  // Committed by the session and pushed; then somebody else changes the same file.
  w.shell("cd lib", () => edit(w.at("lib/a.ts")));
  w.shell("cd lib && git commit", () => (git(w.at("lib"), "commit", "-qam", "x"), git(w.at("lib"), "push", "-q")));
  appendFileSync(w.at("lib/a.ts"), "// another session\n");
  assert.equal(w.open(), "");
});

test("AC3: only commits the session made are asked for, whatever branch is out (F4)", () => {
  const w = workspace();
  const app = w.at("app");
  git(app, "switch", "-qc", "feature");
  git(app, "commit", "-q", "--allow-empty", "-m", "older");
  git(app, "switch", "-q", "main");
  w.shell("cd app && git switch feature", () => git(app, "switch", "-q", "feature"));
  w.end();
  assert.deepEqual([w.repos(), w.commits("app")], [[], 0], "a switch makes no commit");
  w.shell("cd app && ./x && git switch main", () => {
    edit(w.at("app/a.ts"));
    git(app, "commit", "-qam", "mine");
    git(app, "switch", "-q", "main");
  });
  assert.equal(w.commits("app"), 1);
  assert.match(w.open(), /^- .*app: commits not pushed: [0-9a-f]{7} \(feature, no upstream branch; push with -u\)$/);
  // An amended commit replaces the first; pushed, nothing is left.
  git(app, "switch", "-q", "feature");
  w.shell("cd app && git commit --amend", () => git(app, "commit", "-q", "--amend", "-m", "again"));
  assert.match(w.open(), /^- .*app: commits not pushed: [0-9a-f]{7} \(feature, no upstream branch; push with -u\)$/);
  git(app, "push", "-q", "-u", "origin", "feature");
  assert.equal(w.open(), "");
});

test("AC2, AC3: the content decides, not the time (F5)", () => {
  const w = workspace();
  edit(w.at("app/a.ts"));
  edit(w.at("app/b.ts"));
  const when = new Date(2026, 1, 1);
  utimesSync(w.at("app/b.ts"), when, when);
  w.shell("cd app && touch a.ts", () => utimesSync(w.at("app/a.ts"), new Date(), new Date()));
  assert.deepEqual(w.files("app"), []);
  w.shell("cd app", () => {
    writeFileSync(w.at("app/b.ts"), readFileSync(w.at("app/b.ts"), "utf8").replace("x = 2", "x = 7"));
    utimesSync(w.at("app/b.ts"), when, when);
  });
  assert.deepEqual(w.files("app"), ["b.ts"], "same size and time");
  edit(w.at("lib/a.ts"));
  w.shell("cd lib && chmod +x a.ts", () => chmodSync(w.at("lib/a.ts"), 0o755));
  assert.deepEqual(w.files("lib"), ["a.ts"], "only the executable bit, on a file that was dirty before");
  w.shell("cd app && git add a.ts", () => git(w.at("app"), "add", "a.ts"));
  assert.deepEqual(w.files("app"), ["b.ts"], "staging makes an older change nobody's new one");
});

test("AC2: what others change around a failed or unreported call is not the session's (F6)", () => {
  const w = workspace();
  const a = w.at("app/a.ts");
  write(w, a, () => edit(a), "PostToolUseFailure");
  write(w, w.at("lib/a.ts"), () => edit(w.at("lib/a.ts")), "PostToolUse", { tool_response: { isError: true } });
  assert.deepEqual([w.repos(), w.state().watch?.files], [[], {}]);
  w.engine(w.event("PreToolUse", "Write", { file_path: w.at("app/b.ts"), content: HEAD }));
  edit(w.at("app/b.ts"));
  assert.match(w.end(), /none recorded\. Perhaps also, not proven; look before you commit: .*app \(b\.ts\)\./);
  assert.equal(w.open(), "", "named, not asked for");
  write(w, w.at("app/b.ts"), () => appendFileSync(w.at("app/b.ts"), "// mine\n"));
  assert.deepEqual([w.files("app"), w.state().changes?.[w.at("app")].unsure], [["b.ts"], []]);
});

test("AC2, AC3: two calls at once without an id; the folder of a command; a notebook (F1, F2, F10)", () => {
  const w = workspace();
  w.pre("cd app && one", "");
  w.pre("cd app && two", "");
  w.post("cd app && one", "");
  edit(w.at("app/a.ts"));
  w.post("cd app && two", "");
  assert.deepEqual([w.files("app"), w.state().watch?.repos], [["a.ts"], {}]);
  for (const [i, field] of ["workdir", "working_directory", "Cwd"].entries()) {
    const call = (name: string) => w.event(name, "Bash", { command: "gen", [field]: i ? "lib" : w.at("lib") }, "x");
    w.engine(call("PreToolUse"));
    writeFileSync(w.at(`lib/${field}`), "x");
    w.engine(call("PostToolUse"));
  }
  assert.deepEqual(w.files("lib"), ["Cwd", "workdir", "working_directory"]);
  const book = (name: string) => w.event(name, "NotebookEdit", { notebook_path: w.at("app/n.ipynb"), new_source: "x" });
  w.engine(book("PreToolUse"));
  writeFileSync(w.at("app/n.ipynb"), "{}");
  w.engine(book("PostToolUse"));
  assert.deepEqual(w.files("app"), ["a.ts", "n.ipynb"]);
});

test("AC3 negative: a git that fails is no clean repository (F7)", () => {
  const w = workspace();
  const [index, away] = [w.at("app/.git/index"), w.at("app/.git/index.away")];
  w.pre("cd app");
  edit(w.at("app/a.ts"));
  renameSync(index, away);
  writeFileSync(index, "broken");
  const out = w.engine(w.event("PostToolUse", "Bash", { command: "cd app" }));
  assert.match(out.failed?.[0].message ?? "", /git could not tell the state of .*app/);
  renameSync(away, index);
  assert.match(w.end(), /written this session: .*app \(a\.ts\)/, "still open, compared when the turn ends");
  w.shell("cd app", () => edit(w.at("app/b.ts")));
  renameSync(index, away);
  writeFileSync(index, "broken");
  assert.match(w.open(), /app: uncommitted changes cannot be read, git failed/);
});

test("AC2 negative: a denied patch leaves no note for the architecture check (F8)", () => {
  const w = workspace();
  writeFileSync(w.at("app/AGENTS.md"), "---\ntype: package-guide\nprofile: B\n---\n");
  writeFileSync(w.at("app/package.json"), "{}");
  const good = ["*** Add File: app/src/features/x/logic.ts", ...HEAD.trimEnd().split("\n").map((line) => `+${line}`)];
  w.patch("PreToolUse", [...good, "*** Add File: app/src/bad.ts", "+no header"]);
  assert.equal(w.state().archTouched, undefined);
  w.patch("PreToolUse", good);
  assert.deepEqual(w.state().archTouched, [w.at("app/src/features/x/logic.ts")], "control");
});

test("AC3 negative: records of an older version ask for nothing and keep the session (F9)", () => {
  const w = workspace();
  edit(w.at("app/a.ts"));
  const old = { persona: "engineer", begun: { provider: "gpt", model: "m" }, touched: [w.at("app")] };
  writeState(w.session_id, old);
  assert.match(w.end(), /written this session: none recorded\. Perhaps also, not proven; look before you commit: .*app\./);
  assert.equal(w.open(), "");
  // The form of 1c76e14: only these notes are dropped, the persona stays.
  writeState(w.session_id, { ...old, changes: { [w.at("app")]: { head: "x", files: ["a.ts"] } }, watch: { files: { x: "1:2" } } } as never);
  assert.deepEqual([w.state().persona, w.state().changes, w.state().watch], ["engineer", undefined, undefined]);
  w.shell("cd lib", () => edit(w.at("lib/a.ts")));
  assert.deepEqual([w.files("lib"), w.state().persona], [["a.ts"], "engineer"]);
});
