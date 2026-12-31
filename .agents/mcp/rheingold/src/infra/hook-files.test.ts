/*
 * ---metadata---
 * type: test
 * @description: REL-06 AC1, the last moment of an installation: when the new hook cannot take its place, the earlier one is back under its name. The rest runs on real repositories in src/rel-06.test.ts.
 * @depends: infra/hook-files.ts, infra/git.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-06)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createGit } from "./git.ts";
import { installHook } from "./hook-files.ts";

test("AC1 negative: a replacement that fails puts the earlier hook back", () => {
  const repo = mkdtempSync(join(tmpdir(), "rel06-back-"));
  const hooks = join(repo, ".git/hooks");
  execFileSync("git", ["init", "-q", repo]);
  rmSync(hooks, { recursive: true });
  mkdirSync(hooks);
  writeFileSync(join(hooks, "pre-push"), "earlier");
  const rename = () => {
    assert.deepEqual([readFileSync(join(hooks, "pre-push"), "utf8"), readFileSync(join(hooks, "kept"), "utf8")], ["earlier", "earlier"], "never a moment without it");
    throw Object.assign(new Error("no"), { code: "EIO" });
  };
  const rules = { dry: false, stages: ["pre-push"], keepAs: "kept", judge: () => "earlier" as const };
  assert.match(installHook(createGit().run, repo, "pre-push", "ours", rules, rename) ?? "", /pre-push cannot be written or read \(EIO\)/);
  assert.deepEqual([readdirSync(hooks), readFileSync(join(hooks, "pre-push"), "utf8")], [["pre-push"], "earlier"], "nothing is left over");
  assert.equal(installHook(createGit().run, repo, "pre-push", "ours", rules), undefined, "control");
  assert.deepEqual([readdirSync(hooks), readFileSync(join(hooks, "kept"), "utf8")], [["kept", "pre-push"], "earlier"]);
  // Without rules only an equal script is replaced.
  assert.equal(installHook(createGit().run, repo, "pre-push", "ours"), undefined);
  assert.match(installHook(createGit().run, repo, "pre-push", "other") ?? "", /there is another hook already/);
});
