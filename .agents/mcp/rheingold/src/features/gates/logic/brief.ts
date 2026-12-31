/*
 * ---metadata---
 * type: app-source
 * @description: What a gate tool answers, so that it does not fill the context of the session (BUG-01, the user). A call that asks for a move gets yes or no in one line, where the task stands and who is next; after a no the open findings, each with its place and its reason. The status tells what somebody still has to act on whole and the rest by name. The record keeps everything.
 * @layer: business
 * @depends: kernel/failing.ts, features/gates/logic/moves.ts, record.ts, report.ts, review.ts, review-data.ts, screen-data.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the check of the built screen (GRL-03)
 */
import { failing } from "../../../kernel/index.ts";
import { movesFrom } from "./moves.ts";
import type { Actor, HistoryEntry, TaskRecord } from "./record.ts";
import type { Report } from "./report.ts";
import { reviewOf, unsettled, type Finding } from "./review.ts";
import type { CheckResult, Ruling } from "./review-data.ts";
import { screenNow } from "./screen-data.ts";

/** Characters of a failed check: what failed and where. */
const TOLD = 1500;

const check = (one: CheckResult): CheckResult => ({ ...one, output: one.status === "passed" ? "passed" : failing(one.output, TOLD) });
/** Nobody has to act on a settled one any more; an open or answered one is told whole. */
const finding = (one: Finding) => (one.settled === undefined ? one : { id: one.id, state: one.state, location: one.location, settled: one.settled });
const ruling = ({ id, state }: Ruling) => ({ id, state });
const id = (one: { id: string }) => one.id;
const who = (by: Actor): string => (by.kind === "agent" ? by.persona : "the user");

/** One line per entry; the last one with checks keeps them and its commits. */
function lines(history: readonly HistoryEntry[]) {
  const last = history.filter((entry) => entry.review?.checks).at(-1);
  return history.map((entry) => ({
    revision: entry.revision, event: entry.event, at: entry.at, by: who(entry.by),
    ...(entry === last && { review: { commits: entry.review?.commits, checks: entry.review?.checks?.map(check) } })
  }));
}

const summary = (report: Report) => ({
  ...report,
  verdicts: report.verdicts.map((one) => ({ ...one, rulings: one.rulings.map(ruling) })),
  settled: report.settled.map(id),
  unsettled: report.unsettled.map(id),
  checks: report.checks.map(check)
});

/** The status; the record it came from stays as it is. */
export const brief = (status: { ok: boolean; task?: TaskRecord; report?: Report }) => ({
  ...status,
  ...(status.task && { task: { ...status.task, findings: status.task.findings.map(finding), history: lines(status.task.history) } }),
  ...(status.report && { report: summary(status.report) })
});

/** Yes or no, for the event that was just written. */
function verdict(record: TaskRecord, event: string, open: number): string {
  const { id: task, gate } = record;
  if (event === "pass") return `yes: ${task} passed and is done`;
  if (event === "revise") return `no: ${task} did not pass, ${open} finding(s) open${reviewOf(record).phase === "held" ? "; the rounds are spent, the user decides" : ""}`;
  const screen = record.ui ? screenNow(record) : undefined;
  if (event === "check-screen") {
    const unmet = (screen?.views ?? []).filter((v) => !v.met).map((v) => v.decision).join(", ");
    return unmet ? `no: the built screen of ${task} does not meet ${unmet}; the reviewer names it as a finding` : `yes: the built screen of ${task} meets every decision; the verdict can be given`;
  }
  if ((event === "submit" || event === "resubmit") && record.ui && !screen) return `yes: the checks passed, ${task} waits for the check of the built screen, then for the verdict`;
  if (event === "submit" || event === "resubmit") return `yes: the checks passed, ${task} waits for the verdict`;
  if (event === "fix") return `yes: the answer is stored, ${open} finding(s) of ${task} still open`;
  return `yes: ${task} is ${gate}`;
}

/** The answer to a call that asked for a move or selected the task; a refusal is short by itself. */
export function told(out: { ok: boolean; record?: TaskRecord; created?: boolean; warning?: string }) {
  const { record, created, warning } = out;
  if (!out.ok || !record) return out;
  const due = unsettled(record.findings);
  const open = due.filter((one) => one.state === "open");
  const event = created === undefined ? (record.history.at(-1)?.event ?? "") : "open";
  return {
    ok: true,
    answer: verdict(record, event, open.length),
    record: {
      id: record.id, gate: record.gate, revision: record.revision, round: record.round,
      ...(event === "start" && { author: record.author }),
      ...(event === "revise" && { findings: open.map(({ id: name, state, location, impact }) => ({ id: name, state, location, impact })) }),
      ...(event === "fix" && { findings: due.map(({ id: name, state }) => ({ id: name, state })) })
    },
    next: [...new Set(movesFrom(record).filter((m) => !m.engine).map((m) => `${m.by}: ${m.event}`))],
    ...(created !== undefined && { created }),
    ...(warning && { warning })
  };
}
