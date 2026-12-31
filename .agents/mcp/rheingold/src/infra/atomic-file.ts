/*
 * ---metadata---
 * type: app-source
 * @description: Atomic text files between processes (ADR 0022 decision 1, audit S3): writeAtomic replaces a file by a rename in its own folder, so a reader sees the old or the new text, never half of it; updateLocked serialises read, change and replace. The lock is an exclusive SQLite transaction on a lock file (node:sqlite, built in): the operating system holds it for the process, so a paused owner keeps it, a dead one loses it at once, and no lock is ever taken over by age or guess. Waiting is bounded.
 * @layer: infra
 * @depends: node:crypto, node:fs, node:sqlite
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a change may write nothing (GAT-02a)
 */
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/** How long one update waits for the lock. */
export const LOCK_WAIT_MS = 1500;

/** The text of a file, undefined when it does not exist; any other failure throws. */
export function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Replaces the file in one step. */
export function writeAtomic(path: string, text: string): void {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text);
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Opens the lock file; node's "experimental" line for the module is kept off the hook's stderr. */
function openLock(path: string, waitMs: number): DatabaseSync {
  const emit = process.emitWarning;
  process.emitWarning = () => undefined;
  try {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    return new DatabaseSync(path, { timeout: waitMs });
  } finally {
    process.emitWarning = emit;
  }
}

/** Reads, changes and replaces the file while no other process does; `change` returning undefined writes nothing. `check` runs under the lock before the file is read, and stops the update by throwing. Throws when the lock stays busy, and then nothing changed. */
export function updateLocked(path: string, lockPath: string, change: (text: string | undefined) => string | undefined, waitMs: number = LOCK_WAIT_MS, check?: () => void): void {
  const lock = openLock(lockPath, waitMs);
  try {
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      throw new Error(`${path} stayed locked for ${waitMs} ms, nothing was written (${error instanceof Error ? error.message : String(error)})`);
    }
    check?.();
    const next = change(readText(path));
    if (next !== undefined) writeAtomic(path, next);
  } finally {
    // Closing ends the transaction and frees the lock.
    lock.close();
  }
}
