/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the content-band feature. Re-exports only.
 * @layer: surface
 * @depends: features/content-band/logic/parse.ts, logic/band.ts, logic/shell.ts, rules.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: createContentFiles (REL-11a)
 */
export { parseContent, sectionRole, signatures, STAGES, type ContentDoc, type Post, type Signature, type Stage } from "./logic/parse.ts";
export { createContentFiles } from "./io.ts";
export { approvedIds, normalizePostId, onApprovalPrompt, type ContentFiles } from "./logic/approval.ts";
export { checkBand, type BandRoles, type UserApproval } from "./logic/band.ts";
export { checkBandCommand } from "./logic/shell.ts";
export { bandVerdict, contentBandRule, writerOf, type BandRuleDeps } from "./rules.ts";
