/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the git-hooks feature. Re-exports only.
 * @layer: surface
 * @depends: features/git-hooks/logic.ts, features/git-hooks/logic/install.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: logic/install.ts (REL-06)
 */
export { hookScript, installGitHooks, judgeHook } from "./logic/install.ts";
export { preCommit, prePush, type GitHooksDeps } from "./logic.ts";
