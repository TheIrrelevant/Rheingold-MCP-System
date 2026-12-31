/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of rheingold infra: one factory per system port plus the root helpers. Re-exports only; only entry files import it.
 * @layer: surface
 * @depends: root.ts, paths.ts, clock.ts, hash.ts, log.ts, fs.ts, same-file.ts, temp-store.ts, git.ts, public-page.ts, calendar-bridge.ts, transcript.ts, usage.ts, pinger.ts, touchbar.ts, fakes.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: createFileAt (REL-04a)
 */
export { packageDir, workspaceRoot } from "./root.ts";
export { createPaths } from "./paths.ts";
export { createClock, fixedClock } from "./clock.ts";
export { createHasher } from "./hash.ts";
export { createLog } from "./log.ts";
export { createFs } from "./fs.ts";
export { createFileAt } from "./same-file.ts";
export { createSharedFiles } from "./shared-files.ts";
export { createTempStore, safeKey } from "./temp-store.ts";
export { createGit } from "./git.ts";
export { createRunCommand } from "./run-command.ts";
export { createOpenPage, type PageLimits, type PageNet } from "./public-page.ts";
export { createCalendarBridge, type BridgeOptions } from "./calendar-bridge.ts";
export { createTranscript } from "./transcript.ts";
export { createUsageSnapshot, defaultUsagePath } from "./usage.ts";
export { createPinger } from "./pinger.ts";
export { createTraceSink } from "./trace.ts";
export { createAgyUsageStore, createAppStarter, createTouchbarStore, runAgyUsage, lastBootAt, processAlive, startDetached, touchbarBase, touchbarOrigin, userHome, type RawTouchbarStore } from "./touchbar.ts";
export { memoryFs, memoryTempStore } from "./fakes.ts";
export { findEvicted, type EvictedFiles } from "./evicted.ts";
