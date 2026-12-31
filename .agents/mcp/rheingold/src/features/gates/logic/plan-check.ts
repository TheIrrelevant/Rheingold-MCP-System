/*
 * ---metadata---
 * type: app-source
 * @description: Compares the plan of a task with the bytes the user approved; shared by the transitions and the review (ADR 0022 decision 3). `takes` says whether an actor may take a move of the task now, `screenMissing` why a UI task gets no verdict yet.
 * @layer: business
 * @depends: features/gates/logic/moves.ts, ports.ts, record.ts, screen-data.ts, tasks.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: screenMissing (GRL-03)
 */
import { holds, movesFrom, type Move } from "./moves.ts";
import type { GateDeps, Refusal } from "./ports.ts";
import type { Actor, TaskRecord } from "./record.ts";
import { screenNow } from "./screen-data.ts";
import { refuse, taskStatus } from "./tasks.ts";

export const noPlan = (record: TaskRecord): Refusal => refuse("no-plan", `The plan ${record.plan} cannot be read.`, "Put the plan back at its path; nothing was changed.", record);

/** True while the plan has the bytes the user approved. */
export const asApproved = (deps: GateDeps, record: TaskRecord): boolean => deps.places.digest(record.plan) === record.approval?.sha256;

/** Inside review a changed plan stops every verdict, fix and submission; only the user's approval of it leads on. */
export function planHeld(deps: GateDeps, record: TaskRecord): Refusal | undefined {
  if (!deps.places.digest(record.plan)) return noPlan(record);
  if (asApproved(deps, record)) return undefined;
  return refuse("plan-changed", `${record.plan} is not the plan the user approved; ${record.id} is held in review.`, `Put the approved plan back, or let the user approve this one with "approve ${record.id}"; the work is then reviewed anew. Nothing was counted.`, record);
}

/** The record when it stands at `revision`, `event` is open and the actor may take it. */
export function takes(deps: GateDeps, task: string, revision: number, event: Move["event"], actor: Actor): { record: TaskRecord } | Refusal {
  const status = taskStatus(deps, task);
  if (!status.ok) return status;
  const record = status.task;
  if (record.revision !== revision) return refuse("stale", `${record.id} moved on: revision ${record.revision}, not ${revision}.`, "Read its status again and decide from there.", record);
  const move = movesFrom(record).find((m) => m.event === event);
  if (!move) return refuse("illegal-move", `${record.id} takes no ${event} now: it is ${record.gate}${status.review ? `, next is ${status.review.phase}` : ""}.`, status.review?.phase === "held" ? "The review rounds are spent. Show the user the report of gate_status; the user decides." : "Read its status for the allowed actions.", record);
  if (!holds(deps.roles, actor, move.by)) return refuse("not-allowed", `${event} of ${record.id} belongs to: ${move.by}.`, `Leave it to the ${move.by}.`, record);
  return { record };
}

/** Why no verdict is taken on a UI task yet. Asked of a new verdict only, never of a stored one: tasks from before this gate stay as they are. */
export function screenMissing(deps: GateDeps, record: TaskRecord, verdict: "pass" | "revise"): Refusal | undefined {
  if (!record.ui) return undefined;
  const screen = screenNow(record);
  if (!screen) return refuse("no-screen", `Nobody has checked the built screen of ${record.id} on the submitted commits.`, "The ux role does that with gate_submit_ux (commits and screens), then the verdict is given. No round was spent.", record);
  const gone = screen.views.filter((v) => deps.places.digest(v.file) !== v.sha256).map((v) => v.file);
  if (gone.length) return refuse("no-screen", `${gone.join(", ")} is gone or not the file the ux role saw.`, "The ux role looks again with gate_submit_ux. No round was spent.", record);
  const unmet = screen.views.filter((v) => !v.met).map((v) => v.decision);
  if (verdict === "revise" || !unmet.length) return undefined;
  return refuse("no-screen", `The built screen of ${record.id} does not meet ${unmet.join(", ")}.`, "Give the verdict revise and name each as a finding, from round 2 on with a failure: as its command the gate_status call, as its output the view of the decision. Or let the ux role look again. No round was spent.", record);
}
