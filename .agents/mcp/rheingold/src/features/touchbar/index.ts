/*
 * ---metadata---
 * type: app-source
 * @description: Public API of the touchbar feature (ADR 0015): the hook rule, the record logic and the ports infra implements.
 * @layer: backend
 * @depends: features/touchbar/logic.ts, features/touchbar/rules.ts
 * last-updated: 2026-12-10
 * last-model: claude-opus-5-5
 * last-change: agy usage snapshot (agy host step 05)
 */
export { CODEX_IDLE_CLOSE_MS, fileName, isInternal, isStale, nextRecord, STALE_MS, type AppStarter, type Change, type Facts, type Origin, type Phase, type TouchbarRecord, type TouchbarStore } from "./logic.ts";
export { touchbarRule, type TouchbarDeps } from "./rules.ts";
export { AGY_USAGE_EVERY_MS, agyUsageDue, agyUsageSnapshot, type AgyUsageSnapshot } from "./logic/agy-usage.ts";
