/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the hosts module (edit snapshot since S7a, reply formats since S8a, Codex rewrite since S8b, the ordered rule engine since S9a). Re-exports only.
 * @layer: surface
 * @depends: hosts/snapshot.ts, hosts/reply.ts, hosts/codex.ts, hosts/engine.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */
export { createEditSnapshot } from "./snapshot.ts";
export { isDuplicateRun, mergeOutcomes, reply, traceLine } from "./reply.ts";
export { fromCodex, runCodex, type CodexCall } from "./codex.ts";
export { applyAgyEdits, fromAgy } from "./agy.ts";
export { runHook, sessionOf, targetPath, type EngineDeps, type Phase } from "./engine.ts";
