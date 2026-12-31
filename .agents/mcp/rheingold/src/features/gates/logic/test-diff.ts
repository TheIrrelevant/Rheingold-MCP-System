/*
 * ---metadata---
 * type: app-source
 * @description: What the commits of a task did to the tests from before it (AC2 of GAT-06): the write rule cannot follow every command, the commits show it. Without the user's "approve tests" they are not submitted; with it the status names each of them, because the entry alone does not say which change it was given for.
 * @layer: business
 * @depends: features/gates/logic/ports.ts, features/gates/logic/review.ts, features/gates/logic/tasks.ts, features/gates/logic/test-files.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the budget in the status (GAT-07a)
 */
import { budgetOf, type TaskBudget } from "./budget.ts";
import type { GateDeps, Refusal, Result } from "./ports.ts";
import type { TaskRecord } from "./record.ts";
import { outcomeNow } from "./report.ts";
import { reviewOf } from "./review.ts";
import type { Commits } from "./review-data.ts";
import { refuse, taskStatus, type TaskStatus } from "./tasks.ts";
import { isTestFile } from "./test-files.ts";

const NAMED = 10;

/** Workspace paths of the tests the base commits have and these commits change or remove; undefined when git cannot tell. */
function changedTests(deps: GateDeps, record: TaskRecord, commits: Commits): string[] | undefined {
  const found: string[] = [];
  for (const { path: repo, base } of record.repos) {
    const files = base === undefined || !Object.hasOwn(commits, repo) ? undefined : deps.places.changed(repo, base, commits[repo]);
    if (!files) return undefined;
    found.push(...files.filter(isTestFile).map((file) => (repo === "." ? file : `${repo}/${file}`)));
  }
  return found;
}

/** Why these commits cannot be submitted. */
export function testProblem(deps: GateDeps, record: TaskRecord, commits: Commits): Refusal | undefined {
  const tests = changedTests(deps, record, commits);
  if (!tests) return refuse("no-repo", `Git does not tell what ${record.id} changed since its base.`, "Repeat the call; if it stays so, tell the user.", record);
  if (!tests.length || record.history.some((entry) => entry.event === "allow-tests")) return undefined;
  const names = `${tests.slice(0, NAMED).join(", ")}${tests.length > NAMED ? ` and ${tests.length - NAMED} more` : ""}`;
  return refuse("tests-changed", `The commits of ${record.id} change or remove tests from before the task, and the user did not allow it: ${names}.`, `Put them back as they are in the base commit and commit that, or ask the user; their own message "approve tests ${record.id}" allows it.`, record);
}

/** The status with what its children used, with how the checks of a held task ended last, and with the existing tests the submitted commits touch; git runs only when there are commits. */
export function fullStatus(deps: GateDeps, task: string): Result<Omit<TaskStatus, "budget"> & { budget: TaskBudget | null; changedTests?: string[] }> {
  const status = taskStatus(deps, task);
  if (!status.ok) return status;
  const { commits } = reviewOf(status.task);
  Object.assign(status, outcomeNow(deps.last, status.task));
  const tests = Object.keys(commits).length ? (changedTests(deps, status.task, commits) ?? ["git does not tell"]) : [];
  const now = { ...status, budget: budgetOf(deps, status.task) };
  return tests.length ? { ...now, changedTests: tests } : now;
}
