/*
 * ---metadata---
 * type: app-source
 * @description: SESSION_OWNERS: which feature may write each session state key (ADR 0007, enforced by features/session/store.ts since S10b).
 * @layer: shared
 * @depends: kernel/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: approvedTexts (REL-11a)
 */
import type { SessionView } from "./ports.ts";

/**
 * Which feature may write each session key (ADR 0007, enforced since S10b). The file stays one flat JSON object;
 * `patch` throws for any other owner, and the engine's per-rule fail-open reports it.
 */
export const SESSION_OWNERS: Readonly<Record<keyof SessionView, string>> = {
  persona: "session",
  firstPrompt: "session",
  touched: "session",
  changes: "session",
  watch: "session",
  ending: "session",
  stopBlocks: "session",
  ended: "session",
  leftOpen: "session",
  receipts: "session",
  child: "session",
  turn: "session",
  personaAsked: "session",
  begun: "session",
  profileUnlocked: "profile-lock",
  archApproved: "arch",
  archTouched: "arch",
  generateApproved: "generate",
  routeSwitch: "spawn",
  approvedPosts: "content-band",
  approvedTexts: "content-band",
  mode: "modes",
  previousPersona: "modes",
  pendingSpawns: "spawn",
  gateTask: "gates",
  gateCalls: "gates",
  gateSeen: "gates",
  testsApproved: "gates"
};
