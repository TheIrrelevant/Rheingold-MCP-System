/*
 * ---metadata---
 * type: app-source
 * @description: What the spawned children of a task used, computed from the provider logs at every question (GAT-07, ADR 0022 decision 9): each run once by its id, only runs whose caller named the task, and runs without a usage said as that.
 * @layer: business
 * @depends: features/spawn/logic/ports.ts, features/spawn/logic/provider-log.ts, features/spawn/logic/resume-persona.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-07a)
 */
import type { ProviderLogStore } from "./ports.ts";
import type { ProviderLogEntry } from "./provider-log.ts";
import { allLines } from "./resume-persona.ts";

/**
 * Their CLI reports what the whole session has used, also after a resume, so a child counts with its last run only.
 * Measured 2026-12-22: Codex and agy against the calls in their own session records, Claude by a resume.
 */
const SESSION_TOTALS: ReadonlySet<string> = new Set(["codex", "google"]);

export interface TaskSpend {
  /** Of the runs that reported a usage. */
  tokens: number;
  /** Runs that started, each once. */
  runs: number;
  /** Those whose usage is in no number above. */
  unknownRuns: number;
}

/** A child has one session; a run that never got a session id, or whose run id names none, stands alone. */
const childOf = (runId: string): string => (runId.startsWith("unknown@") || !runId.includes("@") ? runId : runId.slice(0, runId.lastIndexOf("@")));
const used = (e: ProviderLogEntry): number => (typeof e.tokens === "number" && Number.isFinite(e.tokens) && e.tokens > 0 ? e.tokens : 0);

/** The runs of `task` among these entries. A line without a run id is a run that was refused before its start. */
export function spendOf(entries: readonly ProviderLogEntry[], task: string): TaskSpend {
  const runs = new Map<string, ProviderLogEntry>();
  for (const e of entries) if (e.taskId === task && typeof e.runId === "string" && e.runId && !runs.has(e.runId)) runs.set(e.runId, e);
  const children = new Map<string, ProviderLogEntry[]>();
  for (const [runId, e] of runs) {
    const key = `${e.provider} ${childOf(runId)}`;
    children.set(key, [...(children.get(key) ?? []), e]);
  }
  const out: TaskSpend = { tokens: 0, runs: runs.size, unknownRuns: 0 };
  for (const own of children.values()) {
    if (!SESSION_TOTALS.has(own[0].provider)) {
      out.tokens += own.reduce((sum, e) => sum + used(e), 0);
      out.unknownRuns += own.filter((e) => !used(e)).length;
      continue;
    }
    const inOrder = [...own].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    const last = inOrder.map((e) => used(e) > 0).lastIndexOf(true);
    // A total that comes later has the runs before it, also those that reported nothing.
    out.tokens += last < 0 ? 0 : used(inOrder[last]);
    out.unknownRuns += inOrder.length - 1 - last;
  }
  return out;
}

/** Reads every log there is: a child can plan a task long before it is opened, and a task can stay open for long. */
export function taskSpend(store: ProviderLogStore, task: string, now: Date): TaskSpend {
  return spendOf(allLines(store, now), task);
}
