/*
 * ---metadata---
 * type: test
 * @description: GAT-03 acceptance cases: a fresh reviewer session bound to the submitted commits, findings CR-n with their life cycle, two rounds that count only accepted verdicts (AC1-AC3), the report of a held task (AC4) and the user's decision on it (AC5). More cases: gat-03-review.test.ts, gat-03-resolve.test.ts.
 * @depends: features/gates/index.ts, testkit/gate-review.test.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: AC4, AC5 (GAT-03b)
 */
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { requestMove, resolveTask } from "./features/gates/index.ts";
import { agent, code, record } from "./testkit/gate-tasks.test.ts";
import { engineer, FAILURE, FOUND, held, MODEL, STILL, submitted, critic } from "./testkit/gate-review.test.ts";
import { says } from "./testkit/gate-tools.test.ts";

test("AC1: fresh session on the same model with passing check and no open findings", () => {
  const t = submitted();
  const commits = { "repos/app": t.first, "repos/lib": t.bases["repos/lib"] };
  assert.deepEqual(t.status().review, { phase: "verdict", commits });
  assert.equal(critic.kind === "agent" && engineer.kind === "agent" && critic.model === engineer.model, true, "the same model");
  t.ran.length = 0;
  const done = record(t.verdict());
  assert.deepEqual([done.gate, done.round, done.findings], ["done", 1, []]);
  assert.deepEqual(t.ran, [`repos/app ${t.first}`, `repos/lib ${t.bases["repos/lib"]}`], "checked again on the reviewed commits");
  const last = done.history.at(-1);
  assert.deepEqual([last?.event, last?.by, last?.review?.commits], ["pass", { kind: "agent", session: "s-critic", persona: "critic", model: MODEL }, commits]);
  assert.deepEqual(t.status().actions, []);
  assert.equal(code(t.verdict()), "illegal-move", "done is the end");
});

test("AC1 negative: author session or obsolete commit -> rejected without consuming a round", () => {
  const t = submitted();
  const before = t.read();
  const none = (out: ReturnType<typeof t.verdict>, want: string, why: string) => {
    assert.equal(code(out), want, why);
    assert.equal(t.read(), before, why);
  };
  none(t.verdict({}, engineer), "not-allowed", "a developer is no reviewer");
  none(t.verdict({}, { ...agent("critic"), session: "s-engineer" }), "bad-review", "the author's session with another persona");
  none(t.verdict({ commits: { "repos/app": t.bases["repos/app"], "repos/lib": t.bases["repos/lib"] } }), "obsolete", "the base was reviewed");
  none(t.verdict({ commits: { "repos/app": t.first } }), "obsolete", "a repo is missing");
  none(t.verdict({ revision: 3 }), "stale", "an older revision");
  const newer = t.work();
  none(t.verdict(), "obsolete", "the repo moved on");
  none(t.verdict({ verdict: "revise", findings: [FOUND] }), "obsolete", "a verdict without a pass binds the same way");
  // The new commit is submitted in place of the old one, which spends no round.
  const again = record(t.submit());
  assert.deepEqual([again.round, t.status().review], [0, { phase: "verdict", commits: { "repos/app": newer, "repos/lib": t.bases["repos/lib"] } }]);
  assert.equal(record(t.verdict()).gate, "done");
});

test("AC2: developer cites a new commit for CR-1", () => {
  const t = submitted();
  const sent = record(t.verdict({ verdict: "revise", findings: [FOUND, { ...FOUND, location: "src/b.ts:7", failure: FAILURE }] }));
  assert.deepEqual([sent.gate, sent.round], ["review", 1]);
  assert.deepEqual(sent.findings, [
    { id: "CR-1", state: "open", round: 1, ...FOUND },
    { id: "CR-2", state: "open", round: 1, ...FOUND, location: "src/b.ts:7", failure: FAILURE }
  ]);
  assert.deepEqual(t.status().actions, [{ event: "fix", to: "review", by: "developer", via: "gate_submit_fix" }, { event: "resubmit", to: "review", by: "developer" }]);
  const commit = t.work();
  const fixed = record(t.fix([{ id: "CR-1", commit: commit.slice(0, 10) }]));
  assert.deepEqual([fixed.gate, fixed.round], ["review", 1]);
  assert.deepEqual(fixed.findings[0], { id: "CR-1", state: "fixed", round: 1, ...FOUND, fix: { repo: "repos/app", commit } });
  assert.equal(fixed.findings[0].settled, undefined, "a claim until the reviewer rules");
  assert.equal(fixed.findings[1].state, "open");
  const both = record(t.fix([{ id: "CR-2", rejection: FAILURE }]));
  assert.deepEqual([both.findings[1].state, both.findings[1].rejection, both.findings[1].settled], ["rejected", FAILURE, undefined]);
});

test("AC2 negative: rejection without command and output -> refused", () => {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND] }));
  const before = t.read();
  const none = (fixes: Parameters<typeof t.fix>[0], want: string, why: string) => {
    assert.equal(code(t.fix(fixes)), want, why);
    assert.equal(t.read(), before, why);
  };
  none([{ id: "CR-1", rejection: { command: "npm test", output: "" } }], "bad-review", "no output");
  none([{ id: "CR-1", rejection: { command: " ", output: "ok" } }], "bad-review", "no command");
  none([{ id: "CR-1" }], "bad-review", "no answer at all");
  none([], "bad-review", "no finding");
  none([{ id: "CR-1", commit: t.first }], "obsolete", "the reviewed commit is no fix");
  none([{ id: "CR-1", commit: t.bases["repos/app"] }], "obsolete", "nor is an older one");
  none([{ id: "CR-1", commit: "HEAD" }], "obsolete", "a name is no commit id");
  none([{ id: "CR-1", commit: "0".repeat(40) }], "obsolete", "an unknown commit");
  const commit = t.work();
  const now = t.read();
  assert.equal(code(t.fix([{ id: "CR-2", commit }])), "bad-review", "an unknown finding");
  assert.equal(code(t.fix([{ id: "CR-1", commit }, { id: "CR-1", rejection: FAILURE }])), "bad-review", "two answers to one finding");
  assert.equal(code(t.fix([{ id: "CR-1", commit }], critic)), "not-allowed");
  assert.equal(t.read(), now);
});

test("AC3: second submission verifies CR-1 on checked head", () => {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND] }));
  const commit = t.work();
  record(t.fix([{ id: "CR-1", commit }]));
  const again = record(t.submit());
  assert.deepEqual([again.gate, again.round, t.status().review?.phase], ["review", 1, "verdict"]);
  const checks = again.history.at(-1)?.review?.checks;
  assert.deepEqual(checks?.[0], { repo: "repos/app", commit, command: "npm test", output: "ok", status: "passed" });
  const done = record(t.verdict({ rulings: [{ id: "CR-1", state: "verified" }] }));
  assert.deepEqual([done.gate, done.round], ["done", 2]);
  assert.deepEqual(done.findings, [{ id: "CR-1", state: "verified", round: 1, ...FOUND, fix: { repo: "repos/app", commit }, settled: 2 }]);
  assert.deepEqual(done.history.slice(3).map((h) => [h.event, h.from, h.to]), [["submit", "implementing", "review"], ["revise", "review", "review"], ["fix", "review", "review"], ["resubmit", "review", "review"], ["pass", "review", "done"]]);
});

test("AC3 negative: duplicate submission or new unsupported opinion -> no extra round or finding", () => {
  const t = submitted();
  const none = (out: { ok: true } | { ok: false; code: string }, want: string, why: string) => {
    assert.equal(out.ok ? "ok" : out.code, want, why);
    assert.equal(t.read(), before, why);
  };
  let before = t.read();
  none(t.submit(), "bad-review", "the same commits submitted twice");
  const first = { verdict: "revise" as const, findings: [FOUND], revision: t.task().revision };
  record(t.verdict(first));
  before = t.read();
  none(t.verdict(first), "stale", "the same verdict sent twice");
  none(t.verdict({ ...first, revision: t.task().revision }), "illegal-move", "a verdict while the developer is next");
  none(t.submit(), "bad-review", "CR-1 has no answer yet");
  record(t.fix([{ id: "CR-1", commit: t.work() }]));
  record(t.submit());
  before = t.read();
  const verified = [{ id: "CR-1", state: "verified" as const }];
  none(t.verdict({ verdict: "revise", findings: [FOUND], rulings: verified }), "bad-review", "a new opinion in round 2");
  none(t.verdict({ findings: [FOUND], rulings: verified }), "bad-review", "a pass with a new finding");
  none(t.verdict(), "bad-review", "CR-1 without a ruling");
  none(t.verdict({ rulings: [{ id: "CR-1", state: "rejected" }] }), "bad-review", "nobody rejected CR-1");
  none(t.verdict({ rulings: [...verified, ...verified] }), "bad-review", "ruled twice");
  none(t.verdict({ rulings: [{ id: "CR-1", state: "open", evidence: "still there" }] }), "bad-review", "a pass that leaves it open");
  none(t.verdict({ verdict: "revise", rulings: [{ id: "CR-1", state: "open" }] }), "bad-review", "open without evidence");
  none(t.verdict({ verdict: "revise", rulings: verified }), "bad-review", "no pass, but nothing open");
  const failed = record(t.verdict({ verdict: "revise", findings: [{ ...FOUND, failure: FAILURE }], rulings: verified }));
  assert.deepEqual([failed.round, failed.findings.map((f) => [f.id, f.state])], [2, [["CR-1", "verified"], ["CR-2", "open"]]], "a reproducible failure counts");
});

test("AC4: second fail", () => {
  const t = held();
  assert.ok(t.last.ok);
  assert.deepEqual([t.last.record.gate, t.last.escalated], ["review", true]);
  const { report, escalated } = t.status();
  assert.deepEqual([escalated, t.last.report], [true, report], "the reviewer's answer and the status say the same");
  const commits = { "repos/app": t.fixed, "repos/lib": t.bases["repos/lib"] };
  assert.deepEqual(report?.settled, [{ id: "CR-1", state: "verified", round: 1, ...FOUND, fix: { repo: "repos/app", commit: t.fixed }, settled: 2 }]);
  assert.deepEqual(report?.unsettled.map((f) => [f.id, f.state, f.evidence, f.note, f.rejection]), [["CR-2", "open", FOUND.evidence, STILL, FAILURE]]);
  assert.deepEqual(report?.verdicts.map((v) => [v.round, v.verdict, v.found, v.commits["repos/app"], v.rulings.length]), [[1, "revise", ["CR-1", "CR-2"], t.first, 0], [2, "revise", [], t.fixed, 2]]);
  assert.deepEqual([report?.commits, report?.checks.map((c) => [c.commit, c.status])], [commits, [[t.fixed, "passed"], [commits["repos/lib"], "passed"]]]);
});

test("AC4 negative: automatic round three or another fix while held -> refused", () => {
  const t = held();
  const commit = t.work();
  const before = t.read();
  assert.deepEqual([t.verdict(), t.verdict({ verdict: "revise", findings: [{ ...FOUND, failure: FAILURE }] }), t.fix([{ id: "CR-2", commit }]), t.submit()].map(code), Array(4).fill("illegal-move"));
  for (const event of ["round", "accept"] as const) assert.equal(code(resolveTask(t.boot(), "EDT-06", event, engineer)), "not-allowed", "only the user decides");
  assert.equal(t.read(), before);
});

test("AC5: round EDT-06", () => {
  const t = held();
  assert.match(says(t.boot(), "round EDT-06") ?? "", /EDT-06 has exactly one more review round/);
  assert.deepEqual([t.status().review?.phase, t.status().escalated], ["fix", undefined]);
  assert.match(says(t.boot(), "round EDT-06") ?? "", /EDT-06 stays as it was/, "rounds do not add up");
  record(t.fix([{ id: "CR-2", commit: t.work() }]));
  record(t.submit());
  record(t.verdict({ verdict: "revise", rulings: [{ id: "CR-2", state: "open", evidence: STILL }] }));
  assert.deepEqual([t.status().escalated, t.task().round, t.status().report?.verdicts.length], [true, 3, 3], "one round, then held again");
  t.check.says = { command: "npm test", output: "1 failing", status: "failed" };
  assert.match(says(t.boot(), "accept EDT-06") ?? "", /done as an exception .*Not settled: CR-2\. Checks: repos\/app failed, repos\/lib failed\./);
  const { task, exception, report, actions } = t.status();
  assert.deepEqual([task.gate, exception, actions, report?.unsettled.map((f) => f.id), report?.checks[0].output], ["done", true, [], ["CR-2"], "1 failing"]);
  assert.deepEqual(task.history.filter((h) => h.by.kind === "user").map((h) => h.event), ["approve", "round", "accept"], "every decision stays on record");
});

test("AC5 negative: changed plan without reapproval -> held, prior verdict cannot pass new scope", () => {
  const t = held();
  const before = t.read();
  appendFileSync(join(t.root, "docs/plan.md"), "more");
  for (const prompt of ["round EDT-06", "accept EDT-06"]) assert.match(says(t.boot(), prompt) ?? "", /stays as it was: docs\/plan\.md is not the plan the user approved/);
  assert.deepEqual([code(t.submit()), t.read(), t.status().escalated], ["illegal-move", before, true]);
  assert.match(says(t.boot(), "approve EDT-06") ?? "", /EDT-06 is approved for/);
  record(requestMove(t.boot(), { task: "EDT-06", to: "implementing", revision: t.task().revision }, engineer));
  record(t.submit());
  assert.deepEqual(t.task().findings.map((f) => [f.id, f.state, f.settled, f.fix, f.note]), [["CR-1", "open", undefined, undefined, undefined], ["CR-2", "open", undefined, undefined, undefined]]);
  assert.equal(code(t.verdict({ rulings: [{ id: "CR-2", state: "verified" }] })), "bad-review", "CR-1 was verified for the old plan only (review 1 F2)");
  assert.equal(record(t.verdict({ rulings: [{ id: "CR-1", state: "verified" }, { id: "CR-2", state: "verified" }] })).gate, "done");
});
