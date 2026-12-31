/*
 * ---metadata---
 * type: library-source
 * @description: Public API of @rheingold/spawn: a spawner that applies the subagent protocol on any provider. Re-exports only.
 * @layer: surface
 * @depends: spawner.ts, provider.ts, policy.ts, prompt.ts, failure.ts, routes.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: NO_ROUTE (PIR-01)
 */
export type { AuthStatus, ModelInfo, Provider, RunOutcome, RunRequest } from "./provider.ts";
export { isChild, SPAWNER_ENV, type ModelRules } from "./policy.ts";
export { childPrompt, parsePersonaMarker, parseRunMarker, personaMarker, resumePrompt, runMarker, type RunMarker } from "./prompt.ts";
export { createSpawner, isChildId, routeModel, type ChildOrigin, type ResumeOptions, type SpawnInput, type Spawner } from "./spawner.ts";
export { classify, parseAgyError, resetOf, type Failure, type FailureInput, type ReasonClass } from "./failure.ts";
export { BUILT_ROUTES, DEFAULT_ROUTES, FAMILY_NAME, familyOf, NO_ROUTE, parseRoutes, resolveRoute, switchSentence, type Family, type Resolved, type RouteLine, type RouteTable } from "./routes.ts";
