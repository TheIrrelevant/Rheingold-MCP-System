/*
 * ---metadata---
 * type: app-source
 * @description: The file behind a path as somebody wrote it, also one that does not exist yet: its real path (links resolved, letter case of the disk), one id for every way to write it, and whether the path itself is a link (REL-04a review 1 F2, review 2 F7, F8).
 * @layer: infra
 * @depends: node:fs, node:path, kernel/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: real path and link (REL-04a review 2)
 */
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { HostDeps } from "../kernel/index.ts";

function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    // A new file: the folders above it may still be links.
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
}

export function createFileAt(platform: string = process.platform): NonNullable<HostDeps["fileAt"]> {
  // The disks of macOS and Windows do not tell letter case apart.
  const folds = platform === "darwin" || platform === "win32";
  return (path) => {
    const at = real(path);
    return { real: at, id: folds ? at.normalize("NFC").toLowerCase() : at, link: lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false };
  };
}
