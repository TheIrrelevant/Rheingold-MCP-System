/*
 * ---metadata---
 * type: app-source
 * @description: Git adapter: `git -C <repo>` through execFileSync (stderr ignored, undefined on failure) and hook scripts through hook-files.ts.
 * @layer: infra
 * @depends: node:child_process, kernel/ports.ts, infra/hook-files.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: hooks where git runs them (REL-06)
 */
import { execFileSync } from "node:child_process";
import type { Git } from "../kernel/index.ts";
import { installHook } from "./hook-files.ts";

/** Variables that lead git to another repository than the folder it is called in; a git hook gets them from its git. */
const ELSEWHERE = /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX|NAMESPACE|GRAFT_FILE|SHALLOW_FILE|IMPLICIT_WORK_TREE|QUARANTINE_PATH|INTERNAL_SUPER_PREFIX)$/;

export function createGit(): Git {
  const call = (repo: string, args: string[], ms?: number, env = process.env): string | undefined => {
    try {
      return execFileSync("git", ["-C", repo, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024, ...(ms ? { timeout: ms } : {}) });
    } catch {
      return undefined;
    }
  };
  /** For the named repository only, whatever git this process runs under. */
  const there = (repo: string, args: string[]) => call(repo, args, undefined, Object.fromEntries(Object.entries(process.env).filter(([name]) => !ELSEWHERE.test(name))));
  return {
    run: (repo, args, ms) => call(repo, args, ms),
    installHook: (repo, name, body, rules) => {
      const against = installHook(there, repo, name, body, rules);
      if (against) throw new Error(against);
    }
  };
}
