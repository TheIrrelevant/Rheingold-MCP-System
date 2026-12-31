/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the spawn feature. Re-exports only.
 * @layer: surface
 * @depends: features/spawn/logic/ports.ts, log-entry.ts, budget.ts, run.ts, watch.ts, guard.ts, child.ts, io.ts, external.ts, tools.ts, rules.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: ROUTE_FILE (GFU-09)
 */
export type { ProviderLogStore, RouteInfo, RouteSource, RouteSwitchLog, RunReport, Spawner, SpawnLogStore, SpawnRequest, SpawnStopStore } from "./logic/ports.ts";
export { filterEntries, LOG_PROVIDERS, monthCharged, monthKey, monthsBetween, parseLines, queryLog, toLine, type LogFilter, type ProviderLogEntry } from "./logic/provider-log.ts";
export { durationCell, formatRow, LOG_HEAD, tokenCell, type SpawnEntry } from "./logic/log-entry.ts";
export {
  assertNotStopped,
  chargeCell,
  claudeRefusal,
  claudeSpawnBlock,
  MAX_AGE_SECONDS,
  parseUsage,
  recordCharge,
  WEEKLY_LIMIT,
  weeklyCell,
  type SpawnNames,
  type Usage
} from "./logic/budget.ts";
export { logRun, resumeChild, spawnChild, type SpawnDeps } from "./logic/run.ts";
export { resumedTask } from "./logic/resume-persona.ts";
export { spendOf, taskSpend, type TaskSpend } from "./logic/task-spend.ts";
export { AGENT_TOOLS, onAgentSpawn, onSubagentStop, transcriptUsage, type PendingSpawn, type WatchDeps } from "./logic/watch.ts";
export { createPersonaCheck, createProviderLog, createRouteSource, createRouteSwitchLog, createSpawnLog, createSpawnStop } from "./io.ts";
export { createChildSpawner } from "./external.ts";
export { budgetCell, providerOf, shellSpawn, type ChildProvider } from "./logic/route.ts";
export { registerSpawnTools } from "./tools.ts";
export { spawnBudgetRule, spawnGuardRule, type GuardDeps } from "./rules.ts";
export { checkRouteEdit, commandedSwitch, credentialCommand, credentialReason, parseSwitch, ROUTE_FILE, routeShellVerdict, switchLine, type RouteEdit, type RouteSwitch } from "./logic/guard.ts";
export { childShellVerdict, childToolVerdict } from "./logic/child.ts";
