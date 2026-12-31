/*
 * ---metadata---
 * type: app-source
 * @description: ChildMarker over the @rheingold/spawn persona marker parser (the only session file that imports the package).
 * @layer: external
 * @depends: @rheingold/spawn, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the task and model of a run (GAT-07b)
 */
import { parsePersonaMarker, parseRunMarker } from "@rheingold/spawn";
import type { ChildMarker } from "./logic/ports.ts";

/** The persona marker counts only in a process the spawner launched (RHEINGOLD_CHILD); pasted into a user's session it is text (GAT-01b, S1). */
export function createChildMarker(launched = false): ChildMarker {
  return {
    parse: (prompt) => (launched ? parsePersonaMarker(prompt) : undefined),
    run: (prompt) => (launched ? parseRunMarker(prompt) : undefined)
  };
}
