/*
 * ---metadata---
 * type: app-source
 * @description: The steps inside review (ADR 0022 decisions 3 and 5): submitWork hands commits that passed their check to the reviewer, submitReview takes a verdict on exactly those commits, submitFix the developer's answers to the findings. What lies outside the record (plan bytes, commits, checks) is looked at here, the rules of the review itself are in review.ts. A refusal counts nothing.
 * @layer: business
 * @depends: features/gates/logic/moves.ts, plan-check.ts, ports.ts, record.ts, report.ts, review.ts, review-data.ts, tasks.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: no verdict on a UI task before its screen check (GRL-03)
 */
import { failing } from "../../../kernel/index.ts";
import type { Move } from "./moves.ts";
import { asApproved, planHeld, screenMissing, takes } from "./plan-check.ts";
import type { GateDeps, Refusal, Result } from "./ports.ts";
import type { Actor, TaskRecord } from "./record.ts";
import { outcomeNow, type Outcome } from "./report.ts";
import { reviewOf, sameCommits, unsettled } from "./review.ts";
import type { CheckResult, Commits, Fix, NewFinding, Output, Ruling } from "./review-data.ts";
import { append, refuse } from "./tasks.ts";
import { testProblem } from "./test-diff.ts";

export interface ReviewInput {
  task: string;
  revision: number;
  verdict: "pass" | "revise";
  /** The commits that were reviewed, from the status. */
  commits: Commits;
  findings: readonly NewFinding[];
  rulings: readonly Ruling[];
}

export interface FixInput {
  task: string;
  revision: number;
  /** Each names the commit that fixes the finding, or the command and output that refute it. */
  fixes: ReadonlyArray<{ id: string; commit?: string; rejection?: Output }>;
}

export const isRefusal = (v: object): v is Refusal => "ok" in v && v.ok === false;

/** The commit every repo stands on now. */
export function heads(deps: GateDeps, record: TaskRecord): Record<string, string> | Refusal {
  const now: Record<string, string> = {};
  for (const { path } of record.repos) {
    const head = deps.places.head(path);
    if (!head) return refuse("no-repo", `${path} has no commit, or is no longer its own repository.`, "Restore the repository, then ask again.", record);
    now[path] = head;
  }
  return now;
}

/** Characters of a failed check in the refusal: what failed and where. */
const TOLD = 1500;

/** Runs the check of every repo on its commit. One that cannot run or fails is a refusal, never a verdict. */
function checked(deps: GateDeps, record: TaskRecord, commits: Commits): CheckResult[] | Refusal {
  if (!deps.check) return refuse("no-check", `${record.id} stays ${record.gate}: the engine cannot run the repository checks yet (GAT-06).`, "Report the work to the user; the task cannot go on without that check.", record);
  const results: CheckResult[] = [];
  for (const [repo, commit] of Object.entries(commits)) {
    const out = deps.check(repo, commit, { task: record.id, revision: record.revision });
    if ("running" in out) return refuse("check-running", `The check of ${repo} has no result yet: ${out.problem}.`, "Repeat the same call in a minute or two and leave the files alone until then. Nothing was counted.", record);
    if ("problem" in out) return refuse("no-check", `The check of ${repo} could not run: ${out.problem}.`, "This says nothing about the work and costs no round. Remove the cause, then repeat the call.", record);
    if (out.status !== "passed") return refuse("check-failed", `${out.command} fails in ${repo} on ${commit}: ${failing(out.output, TOLD)}`, "No round was spent. A developer fixes and commits it; a reviewer names it as a finding with this command and output.", record);
    results.push({ repo, commit, command: out.command, output: out.output, status: "passed" });
  }
  return results;
}

/** Looked at once more under the lock: the plan is the approved one and the repos stand on the commits the entry names. */
export const unmoved = (deps: GateDeps, record: TaskRecord, commits: Commits) => (): Refusal | undefined => {
  if (!asApproved(deps, record)) return refuse("plan-changed", `${record.plan} changed.`, "Read the status and ask again.", record);
  const now = heads(deps, record);
  if (isRefusal(now)) return now;
  return sameCommits(now, commits) ? undefined : refuse("obsolete", `A repo of ${record.id} moved to another commit meanwhile.`, "Read the status and ask again.", record);
};

/** Hands the current commits to the reviewer; the caller has checked role, revision and plan. */
export function submitWork(deps: GateDeps, record: TaskRecord, event: "submit" | "resubmit", actor: Actor): Result {
  if (!deps.check) return checked(deps, record, {}) as Refusal;
  const commits = heads(deps, record);
  if (isRefusal(commits)) return commits;
  const { commits: before, findings } = reviewOf(record);
  for (const { path, base = "" } of record.repos) {
    const from = event === "submit" ? base : before[path];
    if (!deps.places.descends(path, from, commits[path])) return refuse("obsolete", `${path} stands on ${commits[path]}, which does not follow ${from}.`, "Continue on the commits of the task; its history is not rewritten.", record);
  }
  if (event === "submit" && record.repos.every((r) => r.base === commits[r.path])) return refuse("obsolete", `No repo of ${record.id} has a commit after its base.`, "Commit the work first.", record);
  const lost = unsettled(findings).filter((f) => f.fix && !deps.places.descends(f.fix.repo, f.fix.commit, commits[f.fix.repo]));
  if (lost.length) return refuse("obsolete", `The fix of ${lost.map((f) => f.id).join(", ")} is not in the submitted commits.`, "Answer the finding with a commit that is.", record);
  const closed = testProblem(deps, record, commits);
  if (closed) return closed;
  const checks = checked(deps, record, commits);
  if (isRefusal(checks)) return checks;
  return append(deps, record.id, record.revision, { event, review: { commits, checks } }, actor, unmoved(deps, record, commits));
}

/** As `takes`, on the approved plan. */
export function ready(deps: GateDeps, task: string, revision: number, event: Move["event"], actor: Actor): { record: TaskRecord } | Refusal {
  const at = takes(deps, task, revision, event, actor);
  return "record" in at ? (planHeld(deps, at.record) ?? at) : at;
}

export function submitReview(deps: GateDeps, input: ReviewInput, actor: Actor): Result<{ record: TaskRecord } & Outcome> {
  const at = ready(deps, input.task, input.revision, input.verdict, actor);
  if (!("record" in at)) return at;
  const { record } = at;
  const { commits } = reviewOf(record);
  if (!sameCommits(input.commits, commits)) return refuse("obsolete", `The verdict is about other commits than the submitted ones of ${record.id}.`, "Review the commits the status names. No round was spent.", record);
  const unseen = screenMissing(deps, record, input.verdict);
  if (unseen) return unseen;
  /** Under the lock once more: a check takes long, the files of the ux role can change meanwhile (review 1 CR-1). */
  const still = () => screenMissing(deps, record, input.verdict) ?? unmoved(deps, record, commits)();
  const now = heads(deps, record);
  if (isRefusal(now)) return now;
  if (!sameCommits(now, commits)) return refuse("obsolete", `A repo of ${record.id} no longer stands on its submitted commit.`, "The developer submits the new commits, then they are reviewed. No round was spent.", record);
  const { findings, rulings } = input;
  if (input.verdict === "revise") {
    const out = append(deps, record.id, record.revision, { event: "revise", review: { commits, findings, rulings } }, actor, still);
    return out.ok ? { ...out, ...outcomeNow(deps.last, out.record) } : out;
  }
  if (findings.length) return refuse("bad-review", "A pass brings no new finding.", "Give the verdict revise, or leave the finding out. No round was spent.", record);
  const checks = checked(deps, record, commits);
  if (isRefusal(checks)) return checks;
  return append(deps, record.id, record.revision, { event: "pass", review: { commits, checks, rulings } }, actor, still);
}

/** The repo and full id of a commit made after the last verdict and contained in the current head. */
function freshCommit(deps: GateDeps, record: TaskRecord, now: Commits, typed: string): { repo: string; commit: string } | undefined {
  const { reviewed } = reviewOf(record);
  for (const { path: repo } of record.repos) {
    const commit = deps.places.commit(repo, typed);
    if (commit && commit !== reviewed[repo] && deps.places.descends(repo, reviewed[repo], commit) && deps.places.descends(repo, commit, now[repo])) return { repo, commit };
  }
  return undefined;
}

export function submitFix(deps: GateDeps, input: FixInput, actor: Actor): Result {
  const at = ready(deps, input.task, input.revision, "fix", actor);
  if (!("record" in at)) return at;
  const { record } = at;
  const now = heads(deps, record);
  if (isRefusal(now)) return now;
  const fixes: Fix[] = [];
  for (const { id, commit: typed, rejection } of input.fixes) {
    if ((typed === undefined) === (rejection === undefined)) return refuse("bad-review", `The answer to ${id} is a commit or a rejection, one of them.`, "Nothing was counted. Correct it and repeat the call.", record);
    if (rejection) {
      fixes.push({ id, rejection });
      continue;
    }
    const fresh = freshCommit(deps, record, now, typed ?? "");
    if (!fresh) return refuse("obsolete", `${typed} is no commit made after the reviewed one and contained in the current head, in any repo of ${record.id}.`, `Commit the fix of ${id}, then name that commit.`, record);
    fixes.push({ id, ...fresh });
  }
  return append(deps, record.id, record.revision, { event: "fix", review: { fixes } }, actor, unmoved(deps, record, now));
}
