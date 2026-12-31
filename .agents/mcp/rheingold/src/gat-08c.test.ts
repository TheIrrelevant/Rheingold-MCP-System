/*
 * ---metadata---
 * type: test
 * @description: GAT-08c: a repo whose handoffs and lessons every session writes and commits (the .agents folder) can hold a task. Its notes (config gates.checks, `notes`) count for no task, everything else does. Real git, the real registrations and real checks.
 * @depends: features/gates/index.ts, infra/config.ts, testkit/gate-live.test.ts, testkit/gate-tasks.test.ts, testkit/gate-checks.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: merges (review 2, F5, F9)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { createConfig } from "./infra/config.ts";
import { createFs, createGit, createPaths } from "./infra/index.ts";
import { checked, node, REPOS } from "./testkit/gate-checks.test.ts";
import { live } from "./testkit/gate-live.test.ts";
import { INPUT } from "./testkit/gate-tasks.test.ts";

const NOTES = ["handoff", "experience"];
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
const put = (dir: string, file: string, text: string) => {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const save = (dir: string, file: string, text: string) => {
  put(dir, file, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", file);
  return git(dir, "rev-parse", "HEAD");
};

/** A repo with one commit of work, read with and without its notes named. */
function repo() {
  const root = mkdtempSync(join(tmpdir(), "gat08c-"));
  const dir = join(root, "sys");
  mkdirSync(dir);
  git(dir, "init", "-q");
  const places = (notes: readonly string[]) => gates.createPlaces(createFs(), createGit(), createPaths(root), () => notes);
  return { dir, first: save(dir, "src/a.ts", "1"), noted: places(NOTES), plain: places([]) };
}

test("AC3: a note of another session, open or committed, leaves the repo clean and on its commit", () => {
  const { dir, first, noted, plain } = repo();
  put(dir, "handoff/x.md", "half");
  put(dir, "experience/entries/y.md", "lesson");
  assert.deepEqual(noted.unclean("sys"), []);
  assert.equal(plain.unclean("sys")?.length, 2);
  const later = save(dir, "handoff/x.md", "done");
  assert.equal(noted.head("sys"), first);
  assert.equal(plain.head("sys"), later);
});

test("AC3 negative: work beside the notes counts, also in one commit with them, in a merge and in a name that only begins like a note", () => {
  const { dir, noted } = repo();
  put(dir, "handoffs/x.md", "1");
  assert.deepEqual(noted.unclean("sys"), ["handoffs/"]);
  put(dir, "mcp/handoff/x.ts", "1");
  assert.deepEqual(noted.unclean("sys"), ["handoffs/", "mcp/"]);
  put(dir, "handoff/x.md", "1");
  const both = save(dir, "src/a.ts", "2");
  assert.equal(noted.head("sys"), both);
  const main = git(dir, "branch", "--show-current");
  git(dir, "switch", "-q", "-c", "side", "HEAD~1");
  save(dir, "src/b.ts", "1");
  git(dir, "switch", "-q", main);
  git(dir, "merge", "-q", "--no-edit", "side");
  assert.equal(noted.head("sys"), git(dir, "rev-parse", "HEAD"));
  assert.equal(git(dir, "diff", "--name-only", noted.head("sys")!, "HEAD"), "");
});

test("AC3 negative: a repo with nothing but notes has no commit of work, a second note makes none (review 1 F4)", () => {
  const { dir, noted } = repo();
  git(dir, "checkout", "-q", "--orphan", "notes");
  git(dir, "rm", "-rq", "--cached", ".");
  git(dir, "clean", "-fdxq");
  for (const text of ["1", "2"]) {
    save(dir, "handoff/x.md", text);
    assert.equal(noted.head("sys"), undefined);
  }
  assert.equal(noted.head("sys"), undefined);
  const work = save(dir, "src/a.ts", "1");
  assert.equal(noted.head("sys"), work);
});

test("AC3 negative: a commit of notes answers no finding, and a note is no changed test, but a test moved into the notes is gone (review 1 F5, F6)", () => {
  const { dir, noted, plain } = repo();
  const from = save(dir, "src/a.test.ts", "1");
  save(dir, "handoff/test/x.md", "1");
  const note = save(dir, "handoff/test/x.md", "2");
  assert.deepEqual([noted.commit("sys", note), plain.commit("sys", note), noted.commit("sys", from.slice(0, 9))], [undefined, note, from]);
  const next = save(dir, "src/b.ts", "1");
  assert.deepEqual(noted.changed("sys", `${note}~1`, next), []);
  assert.deepEqual(plain.changed("sys", `${note}~1`, next), ["handoff/test/x.md"]);
  git(dir, "mv", "src/a.test.ts", "handoff/a.test.ts");
  git(dir, "commit", "-q", "-m", "away");
  const moved = noted.head("sys")!;
  assert.equal(moved, git(dir, "rev-parse", "HEAD"));
  assert.deepEqual(noted.changed("sys", next, moved), ["src/a.test.ts"]);
});

test("AC3 negative: a merge that changes no file moves the task and answers no finding; notes after it are passed over (review 2 F5, F9)", () => {
  const { dir, first, noted } = repo();
  const main = git(dir, "branch", "--show-current");
  git(dir, "switch", "-q", "-c", "side");
  save(dir, "src/other.ts", "1");
  git(dir, "switch", "-q", main);
  save(dir, "handoff/x.md", "1");
  assert.equal(noted.head("sys"), first);
  git(dir, "merge", "-q", "--no-edit", "-s", "ours", "side");
  const merge = git(dir, "rev-parse", "HEAD");
  assert.equal(noted.head("sys"), merge);
  assert.equal(noted.commit("sys", merge), undefined);
  save(dir, "handoff/x.md", "2");
  assert.equal(noted.head("sys"), merge);
  const work = save(dir, "src/a.ts", "2");
  assert.equal(noted.head("sys"), work);
  git(dir, "switch", "-q", "-c", "more", "HEAD~1");
  save(dir, "src/more.ts", "1");
  git(dir, "switch", "-q", main);
  git(dir, "merge", "-q", "--no-edit", "more");
  const real = git(dir, "rev-parse", "HEAD");
  assert.deepEqual([noted.head("sys"), noted.commit("sys", real)], [real, real], "a merge that brings work is work");
});

test("AC2 negative: a result found with other notes is not taken over (review 1 F2)", async () => {
  const t = checked();
  const [repo] = REPOS;
  const ask = () => t.server().check!(repo, t.bases[repo], { task: "EDT-06", revision: 3 });
  const set = (notes: string[]) => void (t.checks[repo] = { ...node("console.log('fine')"), notes });
  set(["handoff", "src"]);
  ask();
  await t.ended();
  assert.ok("status" in ask());
  assert.equal(t.ran.length, 1);
  set(["handoff"]);
  assert.ok("running" in ask(), "it runs again");
  await t.ended();
  assert.equal(t.ran.length, 2);
});

test("AC3 negative: the config takes only folders inside the repo as notes", () => {
  const root = mkdtempSync(join(tmpdir(), "gat08c-"));
  const entry = (notes: unknown) => {
    writeFileSync(join(root, "rheingold.config.json"), JSON.stringify({ gates: { roles: {}, checks: { sys: { command: ["true"], notes } } } }));
    return createConfig(root, {}).gates?.checks?.sys;
  };
  assert.deepEqual(entry(["handoff", "docs/notes"])?.notes, ["handoff", "docs/notes"]);
  for (const bad of ["handoff", ["", ".", "..", "/", "../x", "a/../b", "*", "a//b", 1], undefined]) assert.deepEqual(entry(bad), { command: ["true"], minutes: 10 }, JSON.stringify(bad));
});

test("AC2: handoffs committed between submission, verdict and acceptance do not disturb a task; work does", async () => {
  const check = node("console.log('fine')");
  const t = await live({ "repos/app": { ...check, notes: NOTES }, "repos/lib": check });
  const app = join(t.w.root, "repos/app");
  const call = await t.connect();
  const ask = (persona: string, name: string, input: Record<string, unknown>) => call(persona, name, { revision: t.record().revision, ...input });
  assert.equal((await call("planner", "gate_open", { plan: INPUT.plan, repos: INPUT.repos, ui: false })).ok, true);
  t.prompt("planner", "approve EDT-06");
  assert.equal((await ask("engineer", "gate_request_transition", { to: "implementing" })).ok, true);
  save(app, "handoff/x.md", "1");
  assert.equal((await ask("engineer", "gate_request_transition", { to: "review" })).code, "obsolete", "a note is no work to submit");
  const work = save(app, "b.ts", "1");
  save(app, "handoff/x.md", "2");
  put(app, "experience/z.md", "open");
  const sent = await ask("engineer", "gate_request_transition", { to: "review" });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  const { commits } = t.record().history.at(-1)!.review!;
  assert.equal(commits!["repos/app"], work);
  save(app, "handoff/x.md", "3");
  const pass = { verdict: "pass", commits, findings: [], rulings: [] };
  const later = save(app, "b.ts", "2");
  assert.equal((await ask("critic", "gate_submit_review", pass)).code, "obsolete", "work after the submission");
  git(app, "reset", "-q", "--hard", `${later}~1`);
  const done = await ask("critic", "gate_submit_review", pass);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(t.record().gate, "done");
});
