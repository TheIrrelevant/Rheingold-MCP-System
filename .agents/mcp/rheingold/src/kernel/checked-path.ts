/*
 * ---metadata---
 * type: app-source
 * @description: Which workspace files the file rules check (inside the root, not in an excluded folder or exempt file) and the metadata rule by path. Pure over Paths; shared by file-rules and the git hooks (draft section 5).
 * @layer: shared
 * @depends: kernel/ports.ts, exclusions.ts, file-checks.ts
 * last-updated: 2026-12-30
 * last-model: claude-opus-5-6
 * last-change: a README may hide its header in a comment, isReadme for the commit check (the user 2026-12-30, .agents/rules/github.md)
 */
import { checkedParts } from "./exclusions.ts";
import { metadataRule } from "./file-checks.ts";
import type { Paths } from "./ports.ts";

/** Lower-case extension without the dot. */
export function extOf(paths: Paths, path: string): string {
  return paths.extname(path).slice(1).toLowerCase();
}

export function isChecked(paths: Paths, root: string, path: string): boolean {
  const rel = paths.relative(root, path);
  if (!rel || rel.startsWith("..") || paths.isAbsolute(rel)) {
    return false;
  }
  return checkedParts(rel.split(/[\\/]/), paths.basename(path), extOf(paths, path));
}

/** A README is the page of its repo on GitHub, which shows front matter as a table above the title. */
export function isReadme(paths: Paths, path: string): boolean {
  return paths.basename(path).toLowerCase() === "readme.md";
}

/** true: header present; false: required but missing; undefined: the file type needs none. A README may hide it in a comment. */
export function hasMetadata(paths: Paths, path: string, content: string): boolean | undefined {
  if (isReadme(paths, path) && content.startsWith("<!-- ---metadata---")) return true;
  return metadataRule(extOf(paths, path), content);
}
