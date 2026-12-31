/*
 * ---metadata---
 * type: app-source
 * @description: What the check of the built screen carries (ADR 0023): for the submitted commits, each design decision of the approved UX report as met or not, with what was seen and the file that shows it.
 * @layer: business
 * @depends: features/gates/logic/record.ts (types), review-data.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GRL-03)
 */
import type { TaskRecord } from "./record.ts";
import { reviewOf, sameCommits } from "./review.ts";
import { isCommit, isObject, isText, type Commits } from "./review-data.ts";

export interface ScreenView {
  /** Id of a decision of the approved UX report. */
  decision: string;
  met: boolean;
  seen: string;
  /** Workspace file that shows it, such as a screenshot. */
  file: string;
}
/** With the SHA-256 the file had; the engine proves that it was there, not what it shows. */
export interface ScreenData {
  commits: Commits;
  views: ReadonlyArray<ScreenView & { sha256: string }>;
}

/** The decisions that are not answered exactly once, and answers to a decision nobody took. */
export const unanswered = (due: readonly string[], named: readonly string[]): string[] =>
  [...new Set([...due.filter((id) => named.filter((n) => n === id).length !== 1), ...named.filter((id) => !due.includes(id))])];

/** Why this is no check of the built screen for the decisions `due` on the submitted `commits`, or undefined. */
export function screenProblem(data: unknown, due: readonly string[], commits: Commits): string | undefined {
  if (!isObject(data) || !isObject(data.commits) || !Object.values(data.commits).every(isCommit)) return "a screen check names the commits it looked at";
  if (!sameCommits(data.commits as Commits, commits)) return "the screen check is about other commits than the submitted ones";
  const { views } = data;
  const whole = Array.isArray(views) && views.length > 0 && views.every((v) => isObject(v) && isText(v.decision) && typeof v.met === "boolean" && isText(v.seen) && isText(v.file) && typeof v.sha256 === "string" && /^[0-9a-f]{64}$/.test(v.sha256));
  if (!whole) return "every view needs its decision, met or not, what was seen, and the file that shows it";
  const wrong = unanswered(due, (views as ScreenView[]).map((v) => v.decision));
  return wrong.length ? `the screen check does not answer every decision of the approved UX report once: ${wrong.join(", ")}` : undefined;
}

/** The last screen check, unless the plan was found changed after it; whether it is about the submitted commits is the caller's question. */
export function screenOf(record: Pick<TaskRecord, "history">): ScreenData | undefined {
  return record.history.filter((e) => e.event === "check-screen" || e.event === "plan-changed").at(-1)?.screen;
}

/** The last check when it is about the submitted commits. */
export function screenNow(record: Pick<TaskRecord, "history" | "repos">): ScreenData | undefined {
  const screen = screenOf(record);
  return screen && sameCommits(screen.commits, reviewOf(record).commits) ? screen : undefined;
}
