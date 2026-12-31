/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): UX evidence for the gate engine. `uxData` is a stored report for the plan as it is; `uiTask` a planned UI task with an analytics file and a published guideline in the workspace, `submit` sends a report as uxer.
 * @depends: features/gates/index.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-04a)
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as gates from "../features/gates/index.ts";
import { agent, commit, INPUT, record, workspace } from "./gate-tasks.test.ts";

export const uxer = agent("uxer");
export const LINE = "2026-12-01,checkout_abandoned,412";
export const RULE = "Keep users informed about what is going on";
export const DATA: gates.UxClaim = { id: "UX1", claim: "users leave at the checkout", confidence: "HIGH", evidence: { type: "data", source: "docs/usage.csv", quote: LINE } };
export const PUBLISHED: gates.UxClaim = { id: "UX2", claim: "the state has to be visible", confidence: "MEDIUM", evidence: { type: "published", source: "docs/guideline.md", quote: RULE } };
export const GUESS: gates.UxClaim = { id: "UX3", claim: "a shorter form helps too", confidence: "LOW" };
export const DECISION: gates.UxDecision = { id: "D1", decision: "show the state of the order", claims: ["UX1", "UX3"] };

export const uxData = (deps: gates.GateDeps, plan = INPUT.plan): gates.UxData =>
  ({ plan: deps.places.digest(plan)!, claims: [{ ...DATA, status: "verified" }], decisions: [{ ...DECISION, claims: ["UX1"] }] });

export function uiTask() {
  const w = workspace();
  writeFileSync(join(w.root, "docs/usage.csv"), `date,event,count\n${LINE}\n2026-12-02,checkout_abandoned,4125\n`);
  writeFileSync(join(w.root, "docs/guideline.md"), `# Heuristics\n\nThe design should always keep\nyou up to date. Keep users informed\n  about what is going on, within reasonable time.\n`);
  for (const repo of ["repos/app", "repos/lib"]) commit(join(w.root, repo));
  record(gates.openTask(w.boot(), { ...INPUT, ui: true }, agent("planner")));
  const task = () => JSON.parse(w.read()) as gates.TaskRecord;
  const status = () => {
    const out = gates.taskStatus(w.boot(), "EDT-06");
    if (!out.ok) throw new Error(out.reason);
    return out;
  };
  const submit = (claims: readonly gates.UxClaim[], over: Partial<gates.UxInput> = {}, actor = uxer, deps = w.boot()) =>
    gates.submitUx(deps, { task: "EDT-06", revision: task().revision, claims, decisions: [{ ...DECISION, claims: claims.slice(0, 1).map((c) => c.id) }], ...over }, actor);
  return { ...w, task, status, submit };
}
