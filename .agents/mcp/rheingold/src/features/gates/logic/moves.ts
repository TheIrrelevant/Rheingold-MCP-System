/*
 * ---metadata---
 * type: app-source
 * @description: The legal moves of a task (ADR 0022 decision 3) as one table: who may take it from which gate to which. Status lists the allowed actions from it, every write and every stored history is checked against it, so they always agree. Inside review the phase says who is next.
 * @layer: business
 * @depends: features/gates/logic/record.ts, ports.ts, review.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: check-screen (GRL-03)
 */
import type { Roles } from "./ports.ts";
import type { Actor, Gate, TaskRecord } from "./record.ts";
import { NO_REVIEW, reviewOf, unsettled, type Phase, type ReviewState } from "./review.ts";

export interface Move {
  event: string;
  from: Gate;
  to: Gate;
  /** A role of config gates.roles, or the user. */
  by: "planner" | "developer" | "reviewer" | "ux" | "user";
  /** Only for tasks with (true) or without (false) a user interface. */
  ui?: boolean;
  /** The one thing the caller brings: the digest of the approved plan, the base commit of every repo, or what the review, UX or screen entry carries. */
  needs?: "sha256" | "bases" | "review" | "ux" | "screen";
  /** Only in this phase of the review. */
  phase?: Phase;
  /** Only while a finding is not settled. */
  finding?: boolean;
  /** The tool that takes it; every other move an agent takes is asked for with gate_request_transition. */
  via?: "gate_submit_ux" | "gate_submit_review" | "gate_submit_fix";
  /** Taken by the engine while it answers a request or a prompt; nobody asks for it, so it is no action of the status. */
  engine?: boolean;
}

export const MOVES: readonly Move[] = [
  { event: "submit-ux", from: "planned", to: "ux", by: "ux", ui: true, needs: "ux", via: "gate_submit_ux" },
  { event: "submit-ux", from: "ux", to: "ux", by: "ux", ui: true, needs: "ux", via: "gate_submit_ux" },
  // Found by the user's approval: the evidence was written for another plan.
  { event: "plan-changed", from: "ux", to: "planned", by: "user", engine: true },
  { event: "approve", from: "planned", to: "approved", by: "user", ui: false, needs: "sha256" },
  { event: "approve", from: "ux", to: "approved", by: "user", ui: true, needs: "sha256" },
  { event: "plan-changed", from: "approved", to: "planned", by: "developer", engine: true },
  { event: "plan-changed", from: "approved", to: "planned", by: "user", engine: true },
  { event: "start", from: "approved", to: "implementing", by: "developer", needs: "bases" },
  { event: "plan-changed", from: "implementing", to: "planned", by: "developer", engine: true },
  { event: "plan-changed", from: "implementing", to: "planned", by: "user", engine: true },
  // The user opens existing tests ("approve tests EDT-06"): the task stays where it is, the diff check reads the entry (GAT-06).
  { event: "allow-tests", from: "implementing", to: "implementing", by: "user", engine: true },
  { event: "allow-tests", from: "review", to: "review", by: "user", phase: "fix", engine: true },
  { event: "submit", from: "implementing", to: "review", by: "developer", needs: "review" },
  { event: "check-screen", from: "review", to: "review", by: "ux", ui: true, needs: "screen", phase: "verdict", via: "gate_submit_ux" },
  { event: "pass", from: "review", to: "done", by: "reviewer", needs: "review", phase: "verdict", via: "gate_submit_review" },
  { event: "revise", from: "review", to: "review", by: "reviewer", needs: "review", phase: "verdict", via: "gate_submit_review" },
  { event: "fix", from: "review", to: "review", by: "developer", needs: "review", phase: "fix", via: "gate_submit_fix" },
  { event: "resubmit", from: "review", to: "review", by: "developer", needs: "review", phase: "fix" },
  // An answer can be changed until the reviewer rules on it; that withdraws the submission.
  { event: "fix", from: "review", to: "review", by: "developer", needs: "review", phase: "verdict", finding: true, via: "gate_submit_fix" },
  // New commits while the verdict is awaited replace the submitted ones; no round is spent.
  { event: "resubmit", from: "review", to: "review", by: "developer", needs: "review", phase: "verdict" },
  { event: "round", from: "review", to: "review", by: "user", phase: "held" },
  { event: "accept", from: "review", to: "done", by: "user", needs: "review", phase: "held" },
  // Only the user takes a changed plan out of review, by approving it; an agent's call leaves the task held.
  { event: "plan-changed", from: "review", to: "planned", by: "user", engine: true }
];

export const movesAt = (gate: Gate, ui: boolean, review: ReviewState = NO_REVIEW): Move[] =>
  MOVES.filter((m) => m.from === gate && (m.ui === undefined || m.ui === ui) && (m.phase === undefined || m.phase === review.phase) && (!m.finding || unsettled(review.findings).length > 0));

/** The moves that lead on from where the task stands. */
export const movesFrom = (record: Pick<TaskRecord, "gate" | "ui" | "history" | "repos">): Move[] => movesAt(record.gate, record.ui, reviewOf(record));

/** True when the actor may act as `role`; the user holds no agent role and no agent is the user. */
export const holds = (roles: Roles, actor: Actor, role: Move["by"]): boolean =>
  role === "user" ? actor.kind === "user" : actor.kind === "agent" && (Object.hasOwn(roles, role) ? roles[role] : []).includes(actor.persona);
