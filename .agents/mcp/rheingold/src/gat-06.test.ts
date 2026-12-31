/*
 * ---metadata---
 * type: test
 * @description: GAT-06 (step file docs/active/rheingold/gate-engine/gate-engine-06.md), AC1 and AC2: the engine runs the configured check of every repo itself, and a submission needs new commits on the base, a clean work tree and untouched older tests. Real git and real processes.
 * @depends: features/gates/index.ts, testkit/gate-checks.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-06a)
 */
import assert from "node:assert/strict";
import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { checked, git, node, REPOS } from "./testkit/gate-checks.test.ts";
import { code, record, user } from "./testkit/gate-tasks.test.ts";

const said = (out: { ok: true } | gates.Refusal) => (out.ok ? "ok" : `${out.code} ${out.reason} ${out.recover}`);

test("AC1: two configured repos -> one captured result per required repo", async () => {
  const t = checked();
  t.checks["repos/lib"] = node("console.error('lib good')");
  const head = t.commit();
  assert.match(said(t.submit()), /^check-running .*repos\/app has no result yet.*was started and takes at most 1 minutes.*Nothing was counted/);
  const task = record(await t.until(() => t.submit()));
  assert.equal(task.gate, "review");
  const commits = { "repos/app": head, "repos/lib": t.bases["repos/lib"] };
  assert.deepEqual(task.history.at(-1)?.review, {
    commits,
    checks: REPOS.map((repo) => ({ repo, commit: commits[repo], command: t.checks[repo].command.join(" "), output: repo === "repos/app" ? "all good" : "lib good", status: "passed" }))
  });
  assert.deepEqual(t.ran, REPOS.map((repo) => `${repo} ${commits[repo]}`), "each once, on the submitted commit");
  assert.deepEqual(t.errors, []);
});

test("AC1 negative: missing command, timeout or nonzero exit -> actionable failure without a review round", async () => {
  const t = checked();
  t.commit();
  const before = t.read();
  const own = t.checks["repos/app"];
  delete t.checks["repos/app"];
  assert.match(said(t.submit()), /^no-check .*rheingold\.config\.json names no usable check for it in gates\.checks; the user adds \{"repos\/app"/);
  t.checks["repos/app"] = { command: ["no-such-program-06"], minutes: 1 };
  assert.match(said(await t.until(() => t.submit())), /^no-check .*no-such-program-06 did not start .*ENOENT.*costs no round/);
  t.checks["repos/app"] = node("console.log('half'); setInterval(() => {}, 1000)", 0.05);
  assert.match(said(await t.until(() => t.submit())), /^no-check .*stopped after 3 s, its time limit; it printed last: half/);
  t.checks["repos/app"] = node("console.log('1 failing'); process.exit(3)");
  const failed = await t.until(() => t.submit());
  assert.match(said(failed), /^check-failed .* fails in repos\/app on [0-9a-f]{40}: 1 failing No round was spent/);
  assert.equal(t.read(), before, "still implementing, nothing counted");
  const runs = t.ran.length;
  assert.equal(code(t.submit()), "check-running", "told once; the same call checks again");
  assert.equal(code(await t.until(() => t.submit())), "check-failed");
  assert.equal(t.ran.length, runs + 1);
  t.checks["repos/app"] = own;
  assert.equal(record(await t.until(() => t.submit())).round, 0);
});

test("AC2: new authorized commit and clean checked tree -> eligible for review", async () => {
  const t = checked({ "repos/app/src/a.test.ts": "old\n", "repos/app/.gitignore": "out/\n" });
  t.put("repos/app/src/a.ts");
  t.put("repos/app/src/new.test.ts");
  t.commit();
  t.put("repos/app/out/ignored.txt");
  assert.equal(record(await t.until(() => t.submit())).gate, "review", "a new test and an ignored file are no obstacle");
  assert.equal("changedTests" in gates.fullStatus(t.server(), "EDT-06"), false);
});

test("AC2: a test the user opened is submitted, and the status names it", async () => {
  const t = checked({ "repos/app/src/a.test.ts": "old\n", "repos/lib/b.test.ts": "old\n" });
  t.put("repos/app/src/a.test.ts", "new\n");
  rmSync(t.at("repos/lib/b.test.ts"));
  t.commit("repos/app");
  t.commit("repos/lib");
  assert.equal(code(t.submit()), "tests-changed");
  record(gates.append(t.server(), "EDT-06", t.task().revision, { event: "allow-tests" }, user));
  assert.equal(record(await t.until(() => t.submit())).gate, "review");
  const status = gates.fullStatus(t.server(), "EDT-06");
  assert.deepEqual(status.ok && status.changedTests, ["repos/app/src/a.test.ts", "repos/lib/b.test.ts"]);
});

test("AC2 negative: unchanged base, unrelated history, uncommitted inputs or unauthorized test diff -> refused", () => {
  const t = checked({ "repos/app/src/a.test.ts": "old\n", "repos/app/src/a.ts": "old\n" });
  const app = t.at("repos/app");
  const before = t.read();
  assert.match(said(t.submit()), /^obsolete No repo of EDT-06 has a commit after its base/);

  t.put("repos/app/src/a.ts", "new\n");
  const head = t.commit();
  t.put("repos/app/src/a.ts", "newer\n");
  t.put("repos/app/left.ts");
  assert.match(said(t.submit()), /^no-check .*changes that are in no commit \(src\/a\.ts, left\.ts\); commit them or take them away/);
  git(app, "reset", "-q", "--hard");
  git(app, "clean", "-fdq");

  renameSync(join(app, "src/a.test.ts"), join(app, "src/b.test.ts"));
  t.commit();
  assert.match(said(t.submit()), /^tests-changed .*did not allow it: repos\/app\/src\/a\.test\.ts\. .*approve tests EDT-06/, "a renamed test is gone from its place");

  git(app, "checkout", "-q", "--orphan", "other");
  t.commit();
  assert.match(said(t.submit()), /^obsolete .*does not follow/);
  git(app, "checkout", "-q", "-B", "back", head);
  assert.deepEqual([t.ran, t.read()], [[], before], "no check ran for any of them");
});
