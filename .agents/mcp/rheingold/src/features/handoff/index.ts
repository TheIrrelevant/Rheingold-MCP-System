/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the handoff feature. Re-exports only.
 * @layer: surface
 * @depends: features/handoff/logic/handoffs.ts, io.ts, tools.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: noteBy (REL-07a)
 */
export { listOpenHandoffs, readHandoff, noteBy, writeHandoff } from "./logic/handoffs.ts";
export type { HandoffStore, OpenHandoff, ReadHandoff } from "./logic/handoffs.ts";
export { handoffText, slug } from "./logic/note.ts";
export type { Handoff, LinkInfo } from "./logic/note.ts";
export { createHandoffStore } from "./io.ts";
export { registerHandoffTools, type HandoffDeps } from "./tools.ts";
