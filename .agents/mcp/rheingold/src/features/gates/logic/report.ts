/*
 * ---metadata---
 * type: app-source
 * @description: What the user gets of a task that is held or was accepted (ADR 0022 decision 3): every verdict, the findings that are settled and those that are not with their evidence, the commits and the last checks. Read from the record, nothing is judged here.
 * @layer: business
 * @depends: features/gates/logic/record.ts, review.ts, review-data.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-03b)
 */
import type { RunCheck } from "./ports.ts";
import type { Actor, TaskRecord } from "./record.ts";
import { reviewOf, type Finding } from "./review.ts";
import type { CheckResult, Commits, Ruling } from "./review-data.ts";

export interface Report {
  verdicts: Array<{ round: number; verdict: string; at: string; by: Actor; commits: Commits; found: string[]; rulings: readonly Ruling[] }>;
  settled: Finding[];
  unsettled: Finding[];
  /** The commits submitted last and what their checks said last. */
  commits: Commits;
  checks: readonly CheckResult[];
}

export interface Outcome {
  /** Held after verdicts without a pass; the user decides. */
  escalated?: true;
  /** Done by the user's acceptance, not by a pass. */
  exception?: true;
  report?: Report;
}

function reportOf(record: TaskRecord): Report {
  const { findings, commits } = reviewOf(record);
  const verdicts = record.history.filter((e) => e.event === "revise" || e.event === "pass").map(({ event, at, by, review = {} }, i) =>
    ({ round: i + 1, verdict: event, at, by, commits: review.commits ?? {}, found: findings.filter((f) => f.round === i + 1).map((f) => f.id), rulings: review.rulings ?? [] }));
  const checks = record.history.filter((e) => e.review?.checks).at(-1)?.review?.checks ?? [];
  return { verdicts, settled: findings.filter((f) => f.settled !== undefined), unsettled: findings.filter((f) => f.settled === undefined), commits, checks };
}

/** How the check of every repo ends by `run`; one that fails or has no result is recorded as that. */
export const outcomes = (run: RunCheck | undefined, { id: task, revision }: TaskRecord, commits: Commits): CheckResult[] =>
  Object.entries(commits).map(([repo, commit]) => {
    const out = run?.(repo, commit, { task, revision }) ?? { problem: "the engine cannot run the repository checks yet (GAT-06)" };
    return "problem" in out ? { repo, commit, command: "", output: out.problem, status: "not-run" } : { repo, commit, command: out.command, output: out.output, status: out.status };
  });

/** As outcomeOf, for the one who tells the user: a held task with how its checks ended last. A final check that failed gave no verdict, so the history does not have it. */
export function outcomeNow(last: RunCheck | undefined, record: TaskRecord): Outcome {
  const out = outcomeOf(record);
  return out.escalated && out.report && last ? { ...out, report: { ...out.report, checks: outcomes(last, record, out.report.commits) } } : out;
}

/** Empty unless the task is held or was accepted. */
export function outcomeOf(record: TaskRecord): Outcome {
  if (reviewOf(record).phase === "held") return { escalated: true, report: reportOf(record) };
  return record.history.at(-1)?.event === "accept" ? { exception: true, report: reportOf(record) } : {};
}
