/*
 * ---metadata---
 * type: app-source
 * @description: Port for a command that takes minutes, and what the workspace config says about the check of a repository.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: notes (GAT-08c)
 */

/** The check of one repository (config gates.checks): the words of the command, no shell reads them, and its time limit. */
export interface RepoCheck {
  command: readonly string[];
  minutes: number;
  /** Folders of the repo that hold no work (handoffs, lessons): every session writes and commits there, so they count for no task. The command must not read them: what is open there is in no commit. */
  notes?: readonly string[];
}

export interface CommandRun {
  /** Exit code; null when there is none. */
  code: number | null;
  /** The end of what it printed, both streams. */
  output: string;
  /** Why it did not run to its own end. */
  problem?: string;
}

/** Runs the words in `cwd` for at most `ms`; `started` gets the process id. Never rejects, and always settles. */
export type RunCommand = (words: readonly string[], cwd: string, ms: number, started?: (pid: number) => void) => Promise<CommandRun>;
