/*
 * ---metadata---
 * type: app-source
 * @description: Transitions with their conditions (ADR 0022 decision 3): approveTask takes the user's approval of the plan as it is now (SHA-256 of its exact bytes), requestMove is what an agent may ask for. Starting needs the approved plan unchanged and pins the commit of every repo; a changed plan loses its approval and starts again at planned, with new UX evidence for a UI task. Nobody assigns a gate.
 * @layer: business
 * @depends: features/gates/logic/moves.ts, plan-check.ts, ports.ts, record.ts, reviews.ts, tasks.ts, ux-data.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: a refused approval names no user interface (GRL-03 review 1)
 */
import { holds, movesFrom } from "./moves.ts";
import { asApproved, noPlan, planHeld } from "./plan-check.ts";
import type { GateDeps, Refusal, Result } from "./ports.ts";
import type { Actor, TaskRecord } from "./record.ts";
import { reviewOf } from "./review.ts";
import { submitWork } from "./reviews.ts";
import { append, refuse, taskStatus } from "./tasks.ts";
import { uxOf } from "./ux-data.ts";

export interface MoveRequest {
  task: string;
  /** The gate asked for. */
  to: string;
  /** The revision the caller read in the status. */
  revision: number;
}

/** What leads on from here, in words. */
function wayOn(record: TaskRecord): string {
  const ways = movesFrom(record).filter((m) => !m.engine).map((m) => (m.by === "user" ? `the user approves with "approve ${record.id}" at the start of an own message` : `${m.event} to ${m.to} (${m.by}${m.via ? ` with ${m.via}` : ""})`));
  const { phase, round, before } = reviewOf(record);
  if (phase === "held") return `${record.id} is held after ${round - before} verdicts without a pass; the user decides in an own message with nothing else in it: "round ${record.id}" (one more round) or "accept ${record.id}" (done as it is); or changes the plan and writes "approve ${record.id}".`;
  return ways.length ? `From ${record.gate}: ${ways.join("; ")}.` : `${record.id} is ${record.gate}; no transition is open to a request.`;
}

/** The user's approval, from an own prompt. Repeated for the same plan it changes nothing; for a changed one it counts anew. */
export function approveTask(deps: GateDeps, task: string, user: Actor): Result {
  const status = taskStatus(deps, task);
  if (!status.ok) return status;
  let record = status.task;
  if (!holds(deps.roles, user, "user")) return refuse("not-allowed", `Only the user approves ${record.id}.`, wayOn(record), record);
  const sha256 = deps.places.digest(record.plan);
  if (!sha256) return noPlan(record);
  if (record.gate === "approved" && record.approval?.sha256 === sha256) return { ok: true, record };
  // Before the first approval the UX evidence says which plan it was written for.
  const written = record.approval?.sha256 ?? uxOf(record)?.plan;
  if (written && written !== sha256 && movesFrom(record).some((m) => m.event === "plan-changed")) {
    const reset = append(deps, record.id, record.revision, { event: "plan-changed" }, user);
    if (!reset.ok) return reset;
    record = reset.record;
  }
  if (!movesFrom(record).some((m) => m.event === "approve")) {
    const why = record.ui && record.gate === "planned" ? "it needs its UX evidence first" : `it is ${record.gate}`;
    return refuse("illegal-move", `${record.id} cannot be approved now: ${why}.`, wayOn(record), record);
  }
  const { plan } = record;
  const same = () => (deps.places.digest(plan) === sha256 ? undefined : refuse("plan-changed", `${plan} changed while it was being approved.`, "The user looks at it and approves again."));
  return append(deps, record.id, record.revision, { event: "approve", sha256 }, user, same);
}

/** The plan is another one than approved: the approval is void and the task starts again at planned. */
function voidApproval(deps: GateDeps, record: TaskRecord, actor: Actor): Refusal {
  const reset = append(deps, record.id, record.revision, { event: "plan-changed" }, actor);
  if (!reset.ok) return reset;
  const next = record.ui ? "The UX evidence has to be submitted again, then the user approves anew." : "The user has to approve it again.";
  return refuse("plan-changed", `${record.plan} is not the plan the user approved; the approval of ${record.id} is void.`, next, reset.record);
}

/** Starts the implementation on the current commit of every repo; a repo of an earlier start keeps its first base. */
function start(deps: GateDeps, record: TaskRecord, actor: Actor): Result {
  const bases: Record<string, string> = {};
  for (const { path } of record.repos) {
    const head = deps.places.head(path);
    if (!head) return refuse("no-repo", `${path} has no commit to start from, or is no longer its own repository.`, "Restore the repository or make its first commit, then ask again.", record);
    bases[path] = head;
  }
  // Compared again under the lock: reading the repositories and waiting for the lock take time.
  const late = () => (asApproved(deps, record) ? undefined : refuse("plan-changed", `${record.plan} changed.`, "Ask again."));
  const out = append(deps, record.id, record.revision, { event: "start", bases }, actor, late);
  return !out.ok && out.code === "plan-changed" ? voidApproval(deps, record, actor) : out;
}

/** An agent's request for the next gate. Every refusal says why and what leads on. */
export function requestMove(deps: GateDeps, request: MoveRequest, actor: Actor): Result {
  const status = taskStatus(deps, request.task);
  if (!status.ok) return status;
  const record = status.task;
  if (record.revision !== request.revision) return refuse("stale", `${record.id} moved on: revision ${record.revision}, not ${request.revision}.`, "Read its status again and decide from there.", record);
  // A held task takes no request at all: what leads on from there is the user's word, not a gate to ask for.
  const move = movesFrom(record).find((m) => m.to === request.to && !m.engine && !m.via && m.phase !== "held");
  if (!move) return refuse("illegal-move", `${record.id} cannot go from ${record.gate} to ${JSON.stringify(request.to)}.`, wayOn(record), record);
  if (move.by === "user") return refuse("not-allowed", `Only the user approves ${record.id}.`, wayOn(record), record);
  if (!holds(deps.roles, actor, move.by)) return refuse("not-allowed", `${move.event} of ${record.id} belongs to: ${move.by}.`, `Leave it to the ${move.by}.`, record);
  // Every request after the approval is about the approved plan (GAT-02b review 1, F2).
  if (record.gate === "review") {
    const held = planHeld(deps, record);
    if (held) return held;
  } else if (record.approval) {
    if (!deps.places.digest(record.plan)) return noPlan(record);
    if (!asApproved(deps, record)) return voidApproval(deps, record, actor);
  }
  if (move.event === "start") return start(deps, record, actor);
  return submitWork(deps, record, move.event === "submit" ? "submit" : "resubmit", actor);
}
