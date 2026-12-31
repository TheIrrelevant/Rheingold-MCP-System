/*
 * ---metadata---
 * type: app-source
 * @description: SharedFiles port: workspace files several processes change (ADR 0022 D1), such as the gate records. Adapter infra/shared-files.ts.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-02a)
 */

/** One replace per update, under a lock. Storage primitive: data, infra and entry only. */
export interface SharedFiles {
  /** Undefined only when the file does not exist; throws when it cannot be read or is reached through a link. */
  read(path: string): string | undefined;
  /** Read, change and replace in one step (folder created when missing); undefined from `change` writes nothing. Throws on a link and when the lock stays busy (nothing changed). */
  update(path: string, change: (text: string | undefined) => string | undefined): void;
}
