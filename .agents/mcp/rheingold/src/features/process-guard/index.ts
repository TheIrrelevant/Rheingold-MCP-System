/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the process-guard feature. Re-exports only.
 * @layer: surface
 * @depends: features/process-guard/logic.ts, rules.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: checkGitHooks (GFU-06)
 */
export { checkCode, checkCommand, checkGitHooks, killTargets, segments } from "./logic.ts";
export { processGuardRule } from "./rules.ts";
