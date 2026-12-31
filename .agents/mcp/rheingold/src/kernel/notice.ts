/*
 * ---metadata---
 * type: app-source
 * @description: The one diagnostic of a degraded hook event (ADR 0022 decision 1, audit H10): one line per failed source and how to go on. Pure.
 * @layer: shared
 * @depends: kernel/types.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-01b review 1, F6 F7)
 */
import type { Failure } from "./types.ts";

const RECOVERY = "What failed checked nothing on this event, so do not read its silence as an approval. Tell the user; the check returns when the cause is fixed.";

/** Failures with the first message of each source. */
export function onePerSource(failed: readonly Failure[]): Failure[] {
  return failed.filter((f, i) => failed.findIndex((g) => g.source === f.source) === i);
}

export function noticeText(failed: readonly Failure[]): string {
  return `Rheingold hooks degraded:\n${onePerSource(failed).map((f) => `- ${f.source}: ${f.message}`).join("\n")}\n${RECOVERY}`;
}
