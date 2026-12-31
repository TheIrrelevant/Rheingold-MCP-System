/*
 * ---metadata---
 * type: app-source
 * @description: iCloud eviction probe: lists workspace files that macOS evicted to iCloud (dataless) with `find -flags +dataless`, pruning each hit so an evicted folder is not listed (listing would download it). Capped, time-limited, fail-open (undefined when find fails or times out, or off macOS).
 * @layer: infra
 * @depends: node:child_process, docs/active/rheingold/maintenance/maintenance-00.md (step 1)
 * last-updated: 2026-12-12
 * last-model: claude-opus-5-5
 * last-change: create
 */
import { spawnSync } from "node:child_process";

export interface EvictedFiles {
  /** Hits found (files or folders), at most `limit + 1` so "more" is visible. */
  count: number;
  /** Workspace-relative paths of the first hits. */
  sample: string[];
  more: boolean;
}

/** Dataless files and folders under `root`; undefined when the probe could not run. */
export function findEvicted(root: string, limit = 10, timeoutMs = 5_000): EvictedFiles | undefined {
  if (process.platform !== "darwin") return undefined;
  const r = spawnSync("find", [root, "-flags", "+dataless", "-print", "-prune"], {
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 1 << 20,
    stdio: ["ignore", "pipe", "ignore"]
  });
  if (r.error || r.signal || typeof r.stdout !== "string") return undefined;
  const hits = r.stdout.split("\n").filter((l) => l !== "");
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return {
    count: hits.length,
    sample: hits.slice(0, limit).map((h) => (h.startsWith(prefix) ? h.slice(prefix.length) : h)),
    more: hits.length > limit
  };
}
