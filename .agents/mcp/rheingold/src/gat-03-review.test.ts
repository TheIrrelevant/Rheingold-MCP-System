/*
 * ---metadata---
 * type: test
 * @description: Corner cases of GAT-03a: the check that fails, cannot run or is overtaken, commits that do not follow the task, rejected findings, the hold after two verdicts, hand-edited records, and the two review tools.
 * @depends: features/gates/index.ts, testkit/gate-review.test.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts, testkit/hooks/adapters.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the user's ways out of a hold (GAT-03b)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { agent, code, INPUT, record, user, workspace, commit } from "./testkit/gate-tasks.test.ts";
import { engineer, FAILURE, FOUND, submitted, critic } from "./testkit/gate-review.test.ts";
import { tools } from "./testkit/gate-tools.test.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { writeState } from "./testkit/hooks/session-gate.test.ts";

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });

test("AC1 negative: a check that fails, cannot run or is overtaken by a commit spends no round", () => {
  const t = submitted();
  const before = t.read();
  const passed = t.check.says;
  t.check.says = { command: "npm test", output: "1 failing", status: "failed" };
  const failed = t.verdict();
  assert.match(failed.ok ? "" : `${failed.code} ${failed.reason}`, /^check-failed npm test fails in repos\/app on [0-9a-f]{40}: 1 failing/);
  t.check.says = { problem: "timeout after 60 s" };
  const stuck = t.verdict();
  assert.match(stuck.ok ? "" : `${stuck.code} ${stuck.reason} ${stuck.recover}`, /^no-check .*timeout after 60 s.*costs no round/);
  t.check.says = passed;
  t.check.during = () => void t.work();
  assert.equal(code(t.verdict()), "obsolete");
  t.check.during = undefined;
  assert.equal(t.read(), before);
  assert.equal(code(gates.submitReview({ ...t.boot(), check: undefined }, { task: "EDT-06", revision: 4, verdict: "pass", commits: t.status().review!.commits, findings: [], rulings: [] }, critic)), "obsolete");
  t.check.says = { command: "npm test", output: "1 failing", status: "failed" };
  assert.equal(code(t.submit()), "check-failed", "nor is the new commit submitted");
  assert.equal(t.read(), before);
});

test("AC1 negative: no pass is recorded on a failed or foreign check, and a missing plan runs none", () => {
  const t = submitted();
  const { commits } = t.status().review!;
  const before = t.read();
  const checks = Object.entries(commits).map(([repo, at]) => ({ repo, commit: at, command: "npm test", output: "", status: "passed" as gates.CheckResult["status"] }));
  const pass = (list: gates.CheckResult[]) => code(gates.append(t.boot(), "EDT-06", 4, { event: "pass", review: { commits, checks: list, rulings: [] } }, critic));
  assert.equal(pass([checks[0], { ...checks[1], status: "failed" }]), "bad-review");
  assert.equal(pass([checks[0], { ...checks[1], commit: t.bases["repos/app"] }]), "bad-review", "a check of another commit");
  assert.equal(pass([checks[0], checks[0]]), "bad-review", "one repo twice");
  t.ran.length = 0;
  renameSync(join(t.root, "docs/plan.md"), join(t.root, "docs/away.md"));
  assert.deepEqual([code(t.verdict()), code(t.submit()), t.ran], ["no-plan", "no-plan", []]);
  assert.equal(t.read(), before);
});

test("AC1 negative: work without a new commit, or off the history of the task, is not submitted", () => {
  const w = workspace();
  const app = join(w.root, "repos/app");
  for (const repo of ["repos/app", "repos/lib"]) commit(join(w.root, repo));
  const deps: gates.GateDeps = { ...w.boot(), check: () => ({ command: "npm test", output: "", status: "passed" }) };
  gates.openTask(deps, INPUT, agent("planner"));
  record(gates.approveTask(deps, "EDT-06", user));
  record(gates.requestMove(deps, { task: "EDT-06", to: "implementing", revision: 2 }, engineer));
  const submit = () => gates.requestMove(deps, { task: "EDT-06", to: "review", revision: 3 }, engineer);
  const none = submit();
  assert.match(none.ok ? "" : `${none.code} ${none.reason}`, /^obsolete No repo of EDT-06 has a commit after its base/);
  git(app, "checkout", "-q", "--orphan", "other");
  // Other content: the same root commit in the same second would have the same id.
  writeFileSync(join(app, "other.txt"), "other");
  commit(app);
  const off = submit();
  assert.match(off.ok ? "" : `${off.code} ${off.reason}`, /^obsolete repos\/app stands on .* does not follow/);
});

test("AC2, AC3: a fix that left the branch is not submitted; a rejection stays a claim until the reviewer rules", () => {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND, FOUND, FOUND] }));
  const lost = t.work("repos/lib");
  record(t.fix([{ id: "CR-1", commit: lost }, { id: "CR-2", rejection: FAILURE }, { id: "CR-3", rejection: FAILURE }]));
  git(join(t.root, "repos/lib"), "reset", "-q", "--hard", "HEAD~1");
  const gone = t.submit();
  assert.match(gone.ok ? "" : `${gone.code} ${gone.reason}`, /^obsolete The fix of CR-1 is not in/);
  const commit = t.work("repos/app");
  const answered = record(t.fix([{ id: "CR-1", commit }]));
  assert.deepEqual(answered.findings[0].fix, { repo: "repos/app", commit }, "a new answer replaces the claim");
  record(t.submit());
  assert.equal(code(t.verdict({ rulings: [{ id: "CR-1", state: "verified" }, { id: "CR-2", state: "rejected" }] })), "bad-review", "CR-3 is still disputed");
  assert.equal(code(t.verdict({ rulings: [{ id: "CR-1", state: "verified" }, { id: "CR-2", state: "rejected" }, { id: "CR-3", state: "verified" }] })), "bad-review", "a rejection is no fix");
  const done = record(t.verdict({ rulings: [{ id: "CR-1", state: "verified" }, { id: "CR-2", state: "rejected" }, { id: "CR-3", state: "rejected", evidence: "agreed" }] }));
  assert.deepEqual([done.gate, done.findings.map((f) => [f.state, f.settled]), done.findings[2].note], ["done", [["verified", 2], ["rejected", 2], ["rejected", 2]], "agreed"]);
});

test("AC3 negative: after the second verdict without a pass no agent moves the task", () => {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND] }));
  record(t.fix([{ id: "CR-1", rejection: FAILURE }]));
  record(t.submit());
  const held = record(t.verdict({ verdict: "revise", rulings: [{ id: "CR-1", state: "open", evidence: "it still fails" }] }));
  assert.deepEqual([held.gate, held.round, held.findings[0].state, held.findings[0].note], ["review", 2, "open", "it still fails"]);
  assert.deepEqual([t.status().review?.phase, t.status().actions], ["held", [{ event: "round", to: "review", by: "user" }, { event: "accept", to: "done", by: "user" }]]);
  const before = t.read();
  const commit = t.work();
  assert.deepEqual([code(t.fix([{ id: "CR-1", commit }])), code(t.submit()), code(t.verdict()), code(gates.approveTask(t.boot(), "EDT-06", user))], ["illegal-move", "illegal-move", "illegal-move", "illegal-move"]);
  const out = t.submit();
  assert.match(out.ok ? "" : out.recover, /held after 2 verdicts without a pass; the user decides/);
  assert.equal(t.read(), before);
});

test("AC1 negative: a session that fixed findings gives no verdict; the reviewer of round 1 may", () => {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND] }));
  const second: gates.Actor = { kind: "agent", session: "s-both", persona: "builder" };
  record(t.fix([{ id: "CR-1", commit: t.work() }], second));
  record(t.submit());
  const rulings = [{ id: "CR-1", state: "verified" as const }];
  const own = t.verdict({ rulings }, { ...second, persona: "critic" } as gates.Actor);
  assert.match(own.ok ? "" : `${own.code} ${own.reason}`, /^bad-review .*this session worked on the task/);
  assert.equal(record(t.verdict({ rulings })).gate, "done");
});

test("AC1-AC3 negative: a hand-edited round, finding or verdict is a broken record", () => {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND] }));
  const good = t.task();
  const stands = (change: (task: gates.TaskRecord) => void) => {
    const task = structuredClone(good);
    change(task);
    writeFileSync(t.file("EDT-06"), JSON.stringify(task));
    return code(gates.taskStatus(t.boot(), "EDT-06"));
  };
  const last = (task: gates.TaskRecord) => task.history.at(-1)!;
  assert.equal(stands(() => undefined), "ok", "control");
  const edits: Array<(task: gates.TaskRecord) => void> = [
    (task) => (task.round = 0),
    (task) => (task.findings = []),
    (task) => (task.findings[0].state = "verified"),
    (task) => delete last(task).review,
    (task) => (last(task).by = engineer),
    (task) => (last(task).review = { ...last(task).review, commits: {} }),
    (task) => (last(task).review = { ...last(task).review, findings: [null as never] }),
    (task) => (last(task).review = { ...last(task).review, fixes: [] }),
    (task) => (task.history[1].review = {}),
    (task) => {
      Object.assign(last(task), { event: "pass", to: "done" });
      task.gate = "done";
    }
  ];
  for (const edit of edits) assert.equal(stands(edit), "broken-record", String(edit));
});

test("AC1, AC2: the review tools act for the session on record, and the hook lets only its own id pass", async () => {
  const t = submitted();
  const { call } = tools(t.boot(), { dev: { persona: "engineer", model: "m" }, rev: { persona: "critic", model: "m" } });
  const seen = await call("gate_status", { task: "EDT-06" });
  const at = (revision: number) => ({ task: "EDT-06", revision, commits: seen.review.commits, rulings: [] });
  assert.equal((await call("gate_submit_review", { ...at(4), verdict: "pass", findings: [], session: "ghost" })).code, "not-allowed");
  assert.equal((await call("gate_submit_review", { ...at(4), verdict: "pass", findings: [], session: "dev" })).code, "not-allowed");
  const out = await call("gate_submit_review", { ...at(4), verdict: "revise", findings: [FOUND], session: "rev" });
  assert.deepEqual([out.record.round, out.record.findings[0].id], [1, "CR-1"]);
  const fixed = await call("gate_submit_fix", { task: "EDT-06", revision: 5, fixes: [{ id: "CR-1", rejection: FAILURE }], session: "dev" });
  assert.equal(fixed.record.findings[0].state, "rejected");
  // No request reaches a verdict or a fix by the name of a gate.
  assert.equal((await call("gate_request_transition", { task: "EDT-06", to: "done", revision: 6, session: "rev" })).code, "illegal-move");

  const session_id = `gat03-${randomUUID()}`;
  writeState(session_id, { persona: "critic", begun: { provider: "claude", model: "m" } });
  for (const tool of ["gate_submit_review", "gate_submit_fix"]) {
    const allow = (session: string) => {
      const verdict = handle("/ws", { hook_event_name: "PreToolUse", session_id, tool_name: `mcp__rheingold__${tool}`, tool_input: { task: "EDT-06", session } });
      return verdict.kind === "verdict" && verdict.verdict.allow;
    };
    assert.deepEqual([allow(session_id), allow("another")], [true, false], tool);
  }
});
