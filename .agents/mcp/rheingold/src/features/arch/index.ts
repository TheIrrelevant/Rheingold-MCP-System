/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the arch feature (ADR 0013). Re-exports only.
 * @layer: surface
 * @depends: features/arch/logic.ts, io.ts, external.ts, rules.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: checkShell (APH-01)
 */
export { createArchChecker } from "./external.ts";
export { createArchTree } from "./io.ts";
export { isApproved, checkApproval, checkNewPackage, checkNewRepo, onArchPrompt, checkedPackage, recordTouch, touchedNotes, type ArchChecker, type ArchFinding, type ArchTree } from "./logic.ts";
export { checkShell, type ShellMade } from "./logic/shell.ts";
export { archRule, type ArchRuleDeps } from "./rules.ts";
