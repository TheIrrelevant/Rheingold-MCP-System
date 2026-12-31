/*
 * ---metadata---
 * type: app-source
 * @description: SharedFiles adapter over atomic-file.ts: workspace records several processes change. A file or folder below the workspace root that is a link is refused, so a record is never read or written elsewhere and a lost target is no missing file. The lock files live outside the workspace (~/.rheingold/locks, one per real path), so iCloud never sees them and processes with different temp folders still share a lock.
 * @layer: infra
 * @depends: node:crypto, node:fs, node:os, node:path, infra/atomic-file.ts, kernel/shared-files.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: links below the root are refused (GAT-02a review 2)
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { SharedFiles } from "../kernel/index.ts";
import { LOCK_WAIT_MS, readText, updateLocked } from "./atomic-file.ts";

/** Throws when the path leaves `root` or a part of it below `root` is a link, also one whose target is gone. */
function assertOwn(root: string, path: string): void {
  const rel = relative(root, path);
  if (!rel || isAbsolute(rel) || rel.split(sep)[0] === "..") throw new Error(`${path} lies outside ${root}`);
  let at = root;
  for (const part of rel.split(sep)) {
    at = join(at, part);
    const entry = lstatSync(at, { throwIfNoEntry: false });
    if (!entry) return;
    if (entry.isSymbolicLink()) throw new Error(`${relative(root, at)} is a link, not a place of its own`);
  }
}

export function createSharedFiles(root: string, locks: string = join(homedir(), ".rheingold", "locks")): SharedFiles {
  return {
    read: (path) => {
      assertOwn(root, path);
      return readText(path);
    },
    update: (path, change) => {
      // Before the folder is made, and again under the lock before the file is read.
      assertOwn(root, path);
      mkdirSync(dirname(path), { recursive: true });
      mkdirSync(locks, { recursive: true });
      const real = join(realpathSync.native(dirname(path)), basename(path));
      updateLocked(real, join(locks, `${createHash("sha1").update(real).digest("hex")}.lock`), change, LOCK_WAIT_MS, () => assertOwn(root, path));
    }
  };
}
