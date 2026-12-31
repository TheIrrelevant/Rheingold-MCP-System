/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): a task of two repositories that engineer implemented and submitted, on real files and git, with a check the test controls. `verdict`, `fix` and `submit` act at the current revision unless told otherwise. `held` is the same task after two verdicts without a pass: CR-1 verified, CR-2 open.
 * @depends: features/gates/index.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: held (GAT-03b)
 */
import { join } from "node:path";
import * as gates from "../features/gates/index.ts";
import { agent, commit, INPUT, record, user, workspace } from "./gate-tasks.test.ts";

export const MODEL = "one-model";
export const engineer: gates.Actor = { kind: "agent", session: "s-engineer", persona: "engineer", model: MODEL };
export const critic: gates.Actor = { kind: "agent", session: "s-critic", persona: "critic", model: MODEL };
export const FOUND: gates.NewFinding = { location: "src/a.ts:1", impact: "a stale plan starts", evidence: "line 1 compares nothing" };
export const FAILURE = { command: "node repro.js", output: "expected 1, got 2" };

export function submitted() {
  const w = workspace();
  const ran: string[] = [];
  /** What the next checks say; `during` runs inside each. */
  const check: { says: ReturnType<gates.RunCheck>; during?: () => void } = { says: { command: "npm test", output: "ok", status: "passed" } };
  const boot = (): gates.GateDeps => ({ ...w.boot(), check: (repo, at) => (ran.push(`${repo} ${at}`), check.during?.(), check.says) });
  const work = (repo = "repos/app") => commit(join(w.root, repo));
  const task = () => JSON.parse(w.read()) as gates.TaskRecord;
  const status = () => {
    const out = gates.taskStatus(boot(), "EDT-06");
    if (!out.ok) throw new Error(out.reason);
    return out;
  };
  const submit = (actor = engineer, revision = task().revision) => gates.requestMove(boot(), { task: "EDT-06", to: "review", revision }, actor);
  const verdict = (over: Partial<gates.ReviewInput> = {}, actor = critic) =>
    gates.submitReview(boot(), { task: "EDT-06", revision: task().revision, verdict: "pass", commits: status().review?.commits ?? {}, findings: [], rulings: [], ...over }, actor);
  const fix = (fixes: gates.FixInput["fixes"], actor = engineer, revision = task().revision) => gates.submitFix(boot(), { task: "EDT-06", revision, fixes }, actor);
  const bases = { "repos/app": work("repos/app"), "repos/lib": work("repos/lib") };
  gates.openTask(boot(), INPUT, agent("planner"));
  record(gates.approveTask(boot(), "EDT-06", user));
  record(gates.requestMove(boot(), { task: "EDT-06", to: "implementing", revision: 2 }, engineer));
  const first = work();
  record(submit());
  return { ...w, boot, ran, check, work, task, status, submit, verdict, fix, bases, first };
}

export const STILL = "it still fails on an empty plan";

export function held() {
  const t = submitted();
  record(t.verdict({ verdict: "revise", findings: [FOUND, { ...FOUND, location: "src/b.ts:7" }] }));
  const fixed = t.work();
  record(t.fix([{ id: "CR-1", commit: fixed }, { id: "CR-2", rejection: FAILURE }]));
  record(t.submit());
  const last = t.verdict({ verdict: "revise", rulings: [{ id: "CR-1", state: "verified" }, { id: "CR-2", state: "open", evidence: STILL }] });
  return { ...t, fixed, last };
}
