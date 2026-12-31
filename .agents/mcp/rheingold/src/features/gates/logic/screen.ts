/*
 * ---metadata---
 * type: app-source
 * @description: The UX gate at the built screen (ADR 0023): the ux role answers every design decision of the approved report on the submitted commits, and no verdict on a UI task is taken before that. An unmet decision stops the pass; the reviewer names it as a finding.
 * @layer: business
 * @depends: features/gates/logic/plan-check.ts, ports.ts, record.ts, review.ts, review-data.ts, reviews.ts, screen-data.ts, tasks.ts, ux-data.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GRL-03)
 */
import { planHeld, takes } from "./plan-check.ts";
import type { GateDeps, Result } from "./ports.ts";
import type { Actor, TaskRecord } from "./record.ts";
import { reviewOf, sameCommits } from "./review.ts";
import type { Commits } from "./review-data.ts";
import { unmoved } from "./reviews.ts";
import { unanswered, type ScreenView } from "./screen-data.ts";
import { append, refuse } from "./tasks.ts";
import { uxOf } from "./ux-data.ts";

export interface ScreenInput {
  task: string;
  revision: number;
  /** The commits that were looked at, from the status. */
  commits: Commits;
  screens: readonly ScreenView[];
}

export function submitScreen(deps: GateDeps, input: ScreenInput, actor: Actor): Result {
  const at = takes(deps, input.task, input.revision, "check-screen", actor);
  if (!("record" in at)) return at;
  const { record } = at;
  const held = planHeld(deps, record);
  if (held) return held;
  const { commits, workers } = reviewOf(record);
  if (workers.includes(actor.session)) return refuse("not-allowed", "This session worked on the task; the built screen is checked in a session of its own.", "Spawn the ux role with the task id.", record);
  if (!sameCommits(input.commits, commits)) return refuse("obsolete", `The screens are of other commits than the submitted ones of ${record.id}.`, "Look at the commits the status names.", record);
  const bad = (reason: string) => refuse("bad-evidence", `${record.id}: ${reason}.`, "Correct it and repeat the call. Nothing was stored.", record);
  const due = (uxOf(record)?.decisions ?? []).map((d) => d.id);
  const wrong = unanswered(due, input.screens.map((s) => s.decision));
  if (wrong.length) return bad(`every design decision of the approved UX report is answered once: ${wrong.join(", ")}`);
  const views = [];
  for (const { decision, met, seen, file } of input.screens) {
    const place = deps.places.plan(file);
    const sha256 = "path" in place ? deps.places.digest(place.path) : undefined;
    if (!("path" in place) || !sha256) return bad(`${decision}: ${"problem" in place ? place.problem : `${file} cannot be read`}`);
    const foreign = foreignProblem(deps, record, place.path);
    if (foreign) return bad(`${decision}: ${foreign}`);
    views.push({ decision, met, seen, file: place.path, sha256 });
  }
  return append(deps, record.id, record.revision, { event: "check-screen", screen: { commits, views } }, actor, unmoved(deps, record, commits));
}

/** Why this file shows nothing about the submitted work: it is not the ux role's own, or it was not written after the submission. A repo at the workspace root owns every file. */
function foreignProblem(deps: GateDeps, record: TaskRecord, path: string): string | undefined {
  if (path === record.plan || path.split("/")[0] === ".agents" || record.repos.some((r) => r.path === "." || path.startsWith(`${r.path}/`))) return `${path} belongs to the task or the engine; the ux role keeps its own file outside the repos`;
  const submitted = record.history.filter((e) => e.event === "submit" || e.event === "resubmit").at(-1);
  return (deps.places.written(path) ?? 0) > Date.parse(submitted?.at ?? "") ? undefined : `${path} was not written after the submission`;
}
