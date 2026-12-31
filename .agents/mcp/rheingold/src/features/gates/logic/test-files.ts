/*
 * ---metadata---
 * type: app-source
 * @description: Which existing tests of a task a write reaches (ADR 0022 decision 8, GAT-05c): test files the base commit has. Tests written in the task are its own. A written path counts as that file; a removed one, and a folder git is given, with everything below; a copied folder with the files it brings.
 * @layer: business
 * @depends: features/gates/logic/ports.ts, features/gates/logic/record.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: folders git is given, copied trees (GAT-05c review 1)
 */
import type { GateDeps } from "./ports.ts";
import type { TaskRecord } from "./record.ts";

const TEST_FILE = /(?:^|\/)(?:__tests__|tests?|spec|testkit|fixtures|__snapshots__)\/|\.(?:test|spec)\.[^/]+$|_test\.[a-z]+$|(?:^|\/)test_[^/]+\.py$|[a-z]Tests?\.(?:swift|java|kt|cs)$/;
export const isTestFile = (path: string): boolean => TEST_FILE.test(path);

export interface Reached {
  /** Workspace-relative. */
  spot: string;
  repo: string;
  /** Everything below goes or changes too. */
  deep: boolean;
}

/** The first existing test among these paths. Throws when git cannot tell: the caller refuses then. */
export function existingTest(deps: GateDeps, record: TaskRecord, reached: readonly Reached[]): string | undefined {
  for (const { path: repo, base } of record.repos) {
    const inside = reached.filter((r) => r.repo === repo).map((r) => ({ ...r, path: repo === "." ? r.spot : r.spot === repo || !r.spot.startsWith(`${repo}/`) ? "" : r.spot.slice(repo.length + 1) }));
    const asked = inside.filter((r) => r.deep || isTestFile(r.path));
    if (!asked.length || base === undefined) continue;
    const files = deps.places.tracked(repo, base, asked.map((r) => r.path));
    if (!files) throw new Error(`git does not tell which tests ${repo} had at ${base.slice(0, 7)}`);
    const found = files.find((file) => isTestFile(file) && asked.some((r) => r.deep || r.path === file));
    if (found) return repo === "." ? found : `${repo}/${found}`;
  }
  return undefined;
}

/** The first existing test a copied folder brings a file over: `from` comes to `spot` with all it holds. */
export function testUnder(deps: GateDeps, record: TaskRecord, trees: ReadonlyArray<{ from: string; spot: string }>): string | undefined {
  for (const { path: repo, base } of trees.length ? record.repos : []) {
    const near = trees.filter(({ spot }) => spot === "." || repo === "." || `${repo}/`.startsWith(`${spot}/`) || spot.startsWith(`${repo}/`));
    if (!near.length || base === undefined) continue;
    const files = deps.places.tracked(repo, base, [""]);
    if (!files) throw new Error(`git does not tell which tests ${repo} had at ${base.slice(0, 7)}`);
    const over = files.filter(isTestFile).map((file) => (repo === "." ? file : `${repo}/${file}`)).find((file) =>
      near.some(({ from, spot }) => (spot === "." || file.startsWith(`${spot}/`)) && deps.places.exists(`${from}/${spot === "." ? file : file.slice(spot.length + 1)}`)));
    if (over) return over;
  }
  return undefined;
}
