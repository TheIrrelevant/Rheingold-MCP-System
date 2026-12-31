/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the gates feature (ADR 0022). Re-exports only. The tools and the hook rule are not in TOOL_GROUPS and HOOK_RULES before the cutover (gate-engine-00.md).
 * @layer: surface
 * @depends: features/gates/logic/record.ts, moves.ts, ports.ts, tasks.ts, requests.ts, review.ts, review-data.ts, reviews.ts, report.ts, resolve.ts, ux-data.ts, ux.ts, binding.ts, caller.ts, shell-writes.ts, io.ts, tools.ts, rules.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the type Patch (APH-01)
 */
export { GATES, taskId, type Actor, type Gate, type HistoryEntry, type TaskRecord } from "./logic/record.ts";
export { MOVES, movesFrom, type Move } from "./logic/moves.ts";
export { ROUNDS, type Finding, type Phase } from "./logic/review.ts";
export type { CheckResult, NewFinding, ReviewData, Ruling } from "./logic/review-data.ts";
export type { Outcome, Report } from "./logic/report.ts";
export { resolveTask } from "./logic/resolve.ts";
export type { CheckedClaim, Evidence, UxClaim, UxData, UxDecision } from "./logic/ux-data.ts";
export { submitUx, type UxInput } from "./logic/ux.ts";
export { submitFix, submitReview, type FixInput, type ReviewInput } from "./logic/reviews.ts";
export type { GateDeps, GateStore, Patch, Places, Refusal, Result, Roles, RunCheck } from "./logic/ports.ts";
export type { TaskBudget } from "./logic/budget.ts";
export { fullStatus } from "./logic/test-diff.ts";
export { append, openTask, taskStatus, type Change, type OpenInput, type TaskStatus } from "./logic/tasks.ts";
export { approveTask, requestMove, type MoveRequest } from "./logic/requests.ts";
export { bindingOf, type Binding } from "./logic/binding.ts";
export { FIELDS, provenCaller, type Caller, type GateCall } from "./logic/caller.ts";
export { registerGateTools, type GateToolDeps } from "./tools.ts";
export { gatesRule } from "./rules.ts";
export { createGateStore, createPlaces } from "./io.ts";
export { createCheck, createKeptCheck, type CheckDeps } from "./io/checks.ts";
export { shellChanges } from "./logic/shell-writes.ts";
