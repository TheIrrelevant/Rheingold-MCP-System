/*
 * ---metadata---
 * type: test
 * @description: GAT-06 (step file docs/active/rheingold/gate-engine/gate-engine-06.md), AC3 and AC4: the check runs at the submission and again on the final commit, a stale result counts for nothing, the user's acceptance keeps what the checks really said, and a tool call waits a short time for its check. Real git and real processes.
 * @depends: features/gates/index.ts, testkit/gate-checks.test.ts, testkit/gate-tools.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-06b)
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { checked, git, node, REPOS } from "./testkit/gate-checks.test.ts";
import { FOUND } from "./testkit/gate-review.test.ts";
import { code, record } from "./testkit/gate-tasks.test.ts";
import { says } from "./testkit/gate-tools.test.ts";

const said = (out: { ok: true } | gates.Refusal) => (out.ok ? "ok" : `${out.code} ${out.reason}`);
const SLOW = "setTimeout(() => console.log('late'), 1500)";

/** Asks for the review through the tool; `port` = the session record it reads. */
async function call(t: ReturnType<typeof checked>, patience?: number, port?: object) {
  let run: ((given: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>) | undefined;
  const server = { tool: (name: string, _t: string, _s: unknown, handler: never) => void (name === "gate_request_transition" && (run = handler)) };
  const session = () => ({ persona: "engineer", model: "m", ...(port ? { port } : {}) }) as gates.Caller;
  gates.registerGateTools(server as never, { gates: t.server(), session, ...(patience === undefined ? {} : { patience }) });
  const out = await run!({ task: "EDT-06", to: "review", revision: t.task().revision, session: "dev" });
  return { ...(JSON.parse(out.content[0].text) as { code?: string; record?: gates.TaskRecord }), isError: out.isError ?? false };
}

/** Round one found CR-1; it is fixed and submitted again. */
async function secondRound() {
  const t = checked();
  t.commit();
  record(await t.until(() => t.submit()));
  record(t.verdict(t.server(), { verdict: "revise", findings: [FOUND] }));
  t.put("repos/app/src/a.ts");
  const fixed = t.commit();
  record(t.fix("CR-1", fixed));
  record(await t.until(() => t.submit()));
  return { ...t, fixed };
}
const VERIFIED = { rulings: [{ id: "CR-1", state: "verified" as const }] };

test("AC3: round two fix head passes final check -> done on that exact head", async () => {
  const t = await secondRound();
  const before = t.ran.length;
  const task = record(await t.until(() => t.verdict(t.server(), VERIFIED)));
  assert.equal(task.gate, "done");
  const commits = { "repos/app": t.fixed, "repos/lib": t.bases["repos/lib"] };
  const { event, review } = task.history.at(-1)!;
  assert.deepEqual([event, review?.commits], ["pass", commits]);
  assert.deepEqual(review?.checks, REPOS.map((repo) => ({ repo, commit: commits[repo], command: t.checks[repo].command.join(" "), output: "all good", status: "passed" })));
  assert.deepEqual(t.ran.slice(before), REPOS.map((repo) => `${repo} ${commits[repo]}`), "run again, not taken from the submission");
});

test("AC3 negative: head changes during check or plan hash changes -> stale result discarded", async () => {
  for (const change of ["head", "plan"] as const) {
    const t = await secondRound();
    t.checks["repos/app"] = node(SLOW);
    const before = t.read();
    const review = { ...VERIFIED, commits: t.task().history.at(-1)!.review!.commits! };
    assert.equal(code(t.verdict(t.server(), review)), "check-running", change);
    if (change === "head") t.commit();
    else writeFileSync(join(t.root, "docs/plan.md"), "# another plan\n");
    await t.ended();
    assert.equal(code(t.verdict(t.server(), review)), change === "head" ? "obsolete" : "plan-changed");
    assert.equal(t.read(), before, `${change}: no verdict, no round`);
  }
});

test("AC4: escalated acceptance -> exception and actual check outcomes remain visible", async () => {
  const t = await secondRound();
  const passes = t.checks["repos/app"];
  t.checks["repos/app"] = node("console.log('2 failing'); process.exit(1)");
  assert.match(said(await t.until(() => t.verdict(t.server(), VERIFIED))), /^check-failed .*2 failing/);
  assert.equal(t.task().gate, "review", "a failed final check alone is no done");
  t.checks["repos/app"] = passes;
  const last = t.verdict(t.server(), { verdict: "revise", rulings: [{ id: "CR-1", state: "open", evidence: "2 failing" }] });
  assert.equal(last.ok && last.report?.checks[0].status, "failed", "in the answer the reviewer hands on (review 2 F3)");
  const held = gates.fullStatus(t.server(), "EDT-06");
  assert.deepEqual(held.ok && [held.escalated, held.report?.checks.map((c) => `${c.repo} ${c.status} ${c.output}`)], [true, ["repos/app failed 2 failing", "repos/lib passed all good"]], "the user sees it before the decision (review 1 F3)");
  const other = t.server().check!;
  while ("running" in other("repos/app", t.fixed, { task: "EDT-07", revision: 1 })) await t.ended();
  const runs = t.ran.length;
  assert.match(says(t.hook(), "accept EDT-06") ?? "", /done as an exception the user accepted, not by a pass .*Not settled: CR-1\. Checks: repos\/app failed, repos\/lib passed\./);
  const status = gates.fullStatus(t.server(), "EDT-06");
  assert.ok(status.ok && status.exception);
  assert.deepEqual(status.report?.checks.map((c) => [c.repo, c.commit, c.status, c.output]), [["repos/app", t.fixed, "failed", "2 failing"], ["repos/lib", t.bases["repos/lib"], "passed", "all good"]]);
  assert.equal(t.ran.length, runs, "the hook runs nothing");
});

test("AC4: without a later check the acceptance takes the result of the submission; none is made up", async () => {
  const t = await secondRound();
  const { commits } = t.task().history.at(-1)!.review!;
  const kept = (task: string, commit: string) => t.hook().check!("repos/app", commit, { task, revision: 9 });
  assert.deepEqual(kept("EDT-06", t.fixed), { command: t.checks["repos/app"].command.join(" "), output: "all good", status: "passed" });
  t.checks["repos/app"] = node(SLOW);
  assert.equal(code(t.verdict(t.server(), VERIFIED)), "check-running");
  assert.equal("status" in kept("EDT-06", t.fixed), true, "a check that still runs has said nothing yet");
  assert.equal(commits?.["repos/app"], t.fixed);
  await t.ended();
  assert.equal((kept("EDT-06", t.fixed) as { output: string }).output, "late", "now it has");
  assert.deepEqual(kept("EDT-06", t.bases["repos/app"]), { problem: "no result of a check is kept for this commit" });
  assert.deepEqual(kept("EDT-07", t.fixed), { problem: "no result of a check is kept for this commit" });
});

test("decision 5: a call that waits acts only for the persona it was proven for (review 1 F1)", async () => {
  const t = checked();
  t.checks["repos/app"] = node(SLOW);
  t.commit();
  const before = t.read();
  const view = { persona: "engineer" };
  const port = { read: () => view, patch: () => undefined };
  const running = call(t, undefined, port);
  setTimeout(() => Object.assign(view, { persona: "planner" }), 300);
  const out = await running;
  assert.deepEqual([out.isError, out.code], [true, "not-allowed"]);
  // Both results are there, so the first try of the next call would submit.
  for (const repo of REPOS) while ("running" in t.server().check!(repo, git(t.at(repo), "rev-parse", "HEAD"), { task: "EDT-06", revision: t.task().revision })) await t.ended();
  assert.equal((await call(t, undefined, port)).code, "not-allowed", "changed while it was in the queue, before the first try (review 2 F1)");
  assert.equal(t.read(), before);
  await t.ended();
});

test("decision 5: a call waits for a short check and answers check-running for a longer one", async () => {
  const t = checked();
  t.commit();
  t.checks["repos/app"] = node("setTimeout(() => {}, 4000)");
  const began = Date.now();
  const short = await call(t, 300);
  assert.deepEqual([short.code, short.isError, Date.now() - began < 3500], ["check-running", true, true]);
  const long = await call(t);
  assert.equal(long.record?.gate, "review", JSON.stringify(long));
});
