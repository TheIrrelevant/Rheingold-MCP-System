/*
 * ---metadata---
 * type: app-source
 * @description: The tokens of a task as gate_status shows them (AC2 of GAT-07, ADR 0022 decision 9): used, the soft limit, and whether a usage is missing. It warns and stops nothing.
 * @layer: business
 * @depends: features/gates/logic/ports.ts, features/gates/logic/record.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-07a)
 */
import type { GateDeps } from "./ports.ts";
import type { TaskRecord } from "./record.ts";

export interface TaskBudget {
  /** null = runs are known, but none reported a usage. */
  tokens: number | null;
  /** Over this it warns. */
  limit?: number;
  runs?: number;
  /** partial and unknown: the task used more than `tokens` says. */
  usage?: "no runs" | "complete" | "partial" | "unknown";
  unknownRuns?: number;
  warning?: string;
  covers?: string;
}

const COVERS = "runs of spawn_agent and spawn_resume that named this task; not the sessions themselves nor sub-agents of the Agent tool";

export function budgetOf({ spent, softTokens: limit }: Pick<GateDeps, "spent" | "softTokens">, record: TaskRecord): TaskBudget | null {
  if (!spent) return record.budget ?? null;
  const { tokens, runs, unknownRuns } = spent(record.id);
  const usage = !runs ? "no runs" : !unknownRuns ? "complete" : tokens ? "partial" : "unknown";
  const over = limit !== undefined && tokens > limit;
  return {
    tokens: usage === "unknown" ? null : tokens,
    ...(limit === undefined ? {} : { limit }),
    runs,
    usage,
    ...(unknownRuns ? { unknownRuns } : {}),
    ...(over ? { warning: `${record.id} used ${usage === "partial" ? "at least " : ""}${tokens} tokens, over the soft limit of ${limit}. Nothing is stopped; tell the user.` } : {}),
    covers: COVERS
  };
}
