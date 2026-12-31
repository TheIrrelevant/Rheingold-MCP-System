/*
 * ---metadata---
 * type: app-source
 * @description: The user's decision on a held task (ADR 0022 decision 3), from an own prompt: round grants exactly one more verdict, accept closes it as an exception on the reviewed commits, with the checks as they end. The third way, a changed plan, is approveTask.
 * @layer: business
 * @depends: features/gates/logic/plan-check.ts, ports.ts, record.ts, review.ts, review-data.ts, reviews.ts, tasks.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the step of a check (GAT-06a)
 */
import { asApproved } from "./plan-check.ts";
import type { GateDeps, Result } from "./ports.ts";
import type { Actor } from "./record.ts";
import { outcomes } from "./report.ts";
import { reviewOf, sameCommits } from "./review.ts";
import { heads, isRefusal, ready, unmoved } from "./reviews.ts";
import { append, refuse, taskStatus } from "./tasks.ts";

export function resolveTask(deps: GateDeps, task: string, event: "round" | "accept", user: Actor): Result {
  const status = taskStatus(deps, task);
  if (!status.ok) return status;
  const at = ready(deps, task, status.task.revision, event, user);
  if (!("record" in at)) return at;
  const { record } = at;
  if (event === "round") {
    const late = () => (asApproved(deps, record) ? undefined : refuse("plan-changed", `${record.plan} changed.`, "Look at the plan, then decide again.", record));
    return append(deps, record.id, record.revision, { event }, user, late);
  }
  const { commits } = reviewOf(record);
  const now = heads(deps, record);
  if (isRefusal(now)) return now;
  if (!sameCommits(now, commits)) return refuse("obsolete", `A repo of ${record.id} no longer stands on the reviewed commit; nobody reviewed what came after.`, `Go back to the reviewed commits and accept again, or give one more round with "round ${record.id}".`, record);
  return append(deps, record.id, record.revision, { event, review: { commits, checks: outcomes(deps.check, record, commits) } }, user, unmoved(deps, record, commits));
}
