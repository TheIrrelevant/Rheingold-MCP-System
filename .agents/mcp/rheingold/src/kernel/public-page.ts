/*
 * ---metadata---
 * type: app-source
 * @description: OpenPage port: the text of a public web page a claim quotes from (ADR 0022 D4). Adapter infra/public-page.ts.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, moved out of features/gates/logic/ports.ts (GAT-04b)
 */

/** The text a reader sees; `problem` = the page was not opened or read, and why. Never rejects. */
export type OpenPage = (url: string) => Promise<{ text: string } | { problem: string }>;
