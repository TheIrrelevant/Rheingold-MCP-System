/*
 * ---metadata---
 * type: test
 * @description: Corner cases of GAT-03b: the phrases round and accept, what an acceptance covers, findings and rounds after a changed plan, hand-edited decisions; and of GAT-03a an answer changed late and a plan changed during review.
 * @depends: features/gates/index.ts, kernel/index.ts, testkit/gate-review.test.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-03b)
 */
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { approvalTargets, commandTargets } from "./kernel/index.ts";
import { code, record } from "./testkit/gate-tasks.test.ts";
import { engineer, FAILURE, FOUND, held, STILL, submitted } from "./testkit/gate-review.test.ts";
import { says } from "./testkit/gate-tools.test.ts";

test("AC2, AC3: an answer can be changed until the reviewer rules; the submission is made again and no round is spent (review 1 F1)", () => {
  const t = submitted();
  assert.equal(t.status().actions.some((a) => a.event === "fix"), false, "nothing to answer before a finding");
  record(t.verdict({ verdict: "revise", findings: [FOUND] }));
  record(t.fix([{ id: "CR-1", rejection: FAILURE }]));
  record(t.submit());
  assert.equal(t.status().actions.some((a) => a.event === "fix"), true);
  // The fix is submitted first and cited afterwards: it is new against the last verdict.
  const commit = t.work();
  record(t.submit());
  const changed = record(t.fix([{ id: "CR-1", commit }]));
  assert.deepEqual([changed.round, changed.findings[0].state, changed.findings[0].rejection, t.status().review?.phase], [1, "fixed", undefined, "fix"]);
  const rulings = [{ id: "CR-1", state: "verified" as const }];
  assert.equal(code(t.verdict({ rulings })), "illegal-move", "withdrawn until it is submitted again");
  assert.equal(code(t.fix([{ id: "CR-1", commit: t.first }])), "obsolete", "the commit of the last verdict is still no fix");
  t.ran.length = 0;
  record(t.submit());
  assert.equal(t.ran.length, 2, "checked again");
  const done = record(t.verdict({ rulings }));
  assert.deepEqual([done.gate, done.round, done.findings[0].settled], ["done", 2, 2]);
});

test("AC1 negative: a changed plan holds the review; nothing passes the old approval", () => {
  const t = submitted();
  const before = t.read();
  appendFileSync(join(t.root, "docs/plan.md"), "more");
  assert.deepEqual([code(t.verdict()), code(t.verdict({ verdict: "revise", findings: [FOUND] })), code(t.submit())], ["plan-changed", "plan-changed", "plan-changed"]);
  assert.equal(t.read(), before);
  writeFileSync(join(t.root, "docs/plan.md"), "# plan\n");
  t.check.during = () => appendFileSync(join(t.root, "docs/plan.md"), "x");
  assert.equal(code(t.verdict()), "plan-changed", "changed while the check ran");
  assert.equal(t.read(), before);
});

test("AC5: round and accept count only as the whole message, for one task", () => {
  for (const verb of ["round", "accept"] as const) {
    for (const prompt of [`${verb} EDT-06`, `ok, ${verb} edt-06.`, `Tamam, ${verb} EDT-06 l\u00fctfen!`, `${verb} EDT-06\nThanks`]) assert.deepEqual(commandTargets(prompt, verb), ["EDT-06"], prompt);
    assert.deepEqual(approvalTargets(`${verb} EDT-06`), [], "no approval");
    const none = [`${verb} EDT-06, iptal`, `${verb} EDT-06. Hay\u0131r, iptal et.`, `${verb} EDT-06. Cancel that.`, `do not ${verb} EDT-06`, `${verb} EDT-06 if the tests pass`, `"${verb} EDT-06"`, `he wrote ${verb} EDT-06`, `${verb} EDT-06?`];
    for (const prompt of none) assert.deepEqual(commandTargets(prompt, verb), [], prompt);
  }
  const t = held();
  const before = t.read();
  // Taken back, explained or followed by anything else (reviews 1 and 2, F1): nothing happens, and the answer may say why.
  for (const more of [". Don't accept it.", " and accept EDT-06 are examples.", ". Kabul etme.", ", just an example", ". I withdraw that.", "\nHay\u0131r, tur verme", ". Then tell me what is left."]) {
    for (const verb of ["round", "accept"]) assert.doesNotMatch(says(t.boot(), `${verb} EDT-06${more}`) ?? "", /one more review round|is done as/, more);
  }
  assert.equal(t.read(), before);
  assert.match(says(t.boot(), "accept EDT-06. Then commit.") ?? "", /nothing was decided\. "accept edt-06" counts only as the whole message/);
  assert.deepEqual(approvalTargets("approve EDT-06. The next round comes later."), ["EDT-06"]);
  assert.match(says(t.boot(), "accept EDT-06, EDT-07") ?? "", /nothing was decided: "accept" names one task/);
  for (const prompt of ["round 2", "accept P03", "round EDT-06, iptal", "accept"]) assert.equal(says(t.boot(), prompt), undefined, prompt);
  assert.deepEqual([says(t.boot(), "accept EDT-06", {}, true), says(t.boot(), "accept EDT-06", { child: true })], [undefined, undefined], "a child is not the user");
  assert.equal(t.read(), before);
});

test("AC5 negative: only a held task is decided, and only for the commits that were reviewed", () => {
  const early = submitted();
  const start = early.read();
  for (const prompt of ["round EDT-06", "accept EDT-06"]) assert.match(says(early.boot(), prompt) ?? "", /stays as it was: EDT-06 takes no (round|accept) now/);
  assert.equal(early.read(), start);
  const t = held();
  const before = t.read();
  t.work("repos/lib");
  assert.match(says(t.boot(), "accept EDT-06") ?? "", /stays as it was: .*nobody reviewed what came after/);
  assert.equal(t.read(), before);
  assert.match(says(t.boot(), "round EDT-06") ?? "", /one more review round/, "the later commit can be reviewed");
});

test("AC5: a check that cannot run stays visible in the exception", () => {
  const t = held();
  t.check.says = { problem: "timeout after 60 s" };
  assert.match(says(t.boot(), "accept EDT-06") ?? "", /Checks: repos\/app not-run \(timeout after 60 s\)/);
  assert.deepEqual(t.status().report?.checks.map((c) => c.status), ["not-run", "not-run"]);
  assert.match(says(t.boot(), "round EDT-06") ?? "", /stays as it was/, "done is the end");
});

test("AC5: a new approval opens claims again and starts two new rounds; ids go on", () => {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND] }));
  record(t.fix([{ id: "CR-1", rejection: FAILURE }]));
  record(t.submit());
  appendFileSync(join(t.root, "docs/plan.md"), "more");
  assert.match(says(t.boot(), "approve EDT-06") ?? "", /is approved for/);
  const { findings, round, gate } = t.task();
  assert.deepEqual([gate, round, findings], ["approved", 1, [{ id: "CR-1", state: "open", round: 1, ...FOUND }]]);
  record(gates.requestMove(t.boot(), { task: "EDT-06", to: "implementing", revision: t.task().revision }, engineer));
  t.work();
  record(t.submit());
  assert.equal(code(t.verdict({ rulings: [{ id: "CR-1", state: "rejected" }] })), "bad-review", "dropped only with evidence");
  const first = record(t.verdict({ verdict: "revise", findings: [FOUND], rulings: [{ id: "CR-1", state: "rejected", evidence: "not part of the new plan" }] }));
  assert.deepEqual([first.round, first.findings.map((f) => [f.id, f.state]), t.status().review?.phase], [2, [["CR-1", "rejected"], ["CR-2", "open"]], "fix"], "a first round again, so an opinion counts");
  record(t.fix([{ id: "CR-2", rejection: FAILURE }]));
  record(t.submit());
  record(t.verdict({ verdict: "revise", rulings: [{ id: "CR-2", state: "open", evidence: STILL }] }));
  assert.deepEqual([t.task().round, t.status().escalated], [3, true]);
});

test("AC5 negative: a hand-edited decision is a broken record", () => {
  const t = held();
  assert.match(says(t.boot(), "accept EDT-06") ?? "", /exception/);
  const good = t.task();
  const stands = (change: (last: gates.HistoryEntry, task: gates.TaskRecord) => void) => {
    const task = structuredClone(good);
    change(task.history.at(-1)!, task);
    writeFileSync(t.file("EDT-06"), JSON.stringify(task));
    return code(gates.taskStatus(t.boot(), "EDT-06"));
  };
  assert.equal(stands(() => undefined), "ok", "control");
  assert.equal(stands((last) => (last.by = engineer)), "broken-record", "an agent accepted");
  assert.equal(stands((last) => delete last.review), "broken-record", "no checks");
  assert.equal(stands((last) => (last.review = { ...last.review, checks: [] })), "broken-record", "a repo without its check");
  assert.equal(stands((last) => (last.review = { ...last.review, commits: { ...last.review?.commits, "repos/app": t.first } })), "broken-record", "other commits");
  assert.equal(stands((_last, task) => task.history.splice(-2, 1)), "broken-record", "accepted without the second verdict");
});
