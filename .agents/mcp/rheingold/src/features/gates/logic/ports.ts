/*
 * ---metadata---
 * type: app-source
 * @description: Ports and results of the gates feature: GateStore (one record text per task), Places (canonical plan and repo paths, commits), RunCheck, the deps bag, and the refusal every use case returns instead of throwing.
 * @layer: business
 * @depends: kernel/ports.ts, kernel/public-page.ts, features/gates/logic/record.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: Patch, Places.patched (APH-01)
 */
import type { Clock, OpenPage } from "../../../kernel/index.ts";
import type { Gate, TaskRecord } from "./record.ts";

/** Record texts by exact task id. Both methods throw when a record exists but cannot be read; update also when it stays locked. */
export interface GateStore {
  /** Workspace-relative file of a task, named in messages. */
  file(id: string): string;
  read(id: string): string | undefined;
  /** Which task a session was bound to last, kept beside the records, for a session that lost its own record. `read` throws when a note is there but cannot be read. Older test kits have none. */
  sessions?: { read(session: string): string | undefined; write(session: string, text: string): void };
  /** Read, change and replace in one step between processes; `change` returning undefined writes nothing. */
  update(id: string, change: (text: string | undefined) => string | undefined): void;
}

/** Folder of the records, workspace-relative; only the engine writes in it. */
export const RECORDS = ".agents/gates";
/** The workspace config; it names the roles and the checks. */
export const CONFIG = "rheingold.config.json";

export type Place = { path: string } | { problem: string };

/** A patch and the full path of the folder it goes to; `strip` as -p has it. */
export interface Patch {
  /** The line writes it itself, so its text is not on the disk yet. */
  made: boolean;
  /** Which patch of the line it is. */
  nth: number;
  folder: string;
  strip: string;
  files: string[];
}

/** Resolves what a caller typed to the one workspace-relative path it stands for (symlinks and letter case included). */
export interface Places {
  /** Full paths of every file these patches change, make, remove or rename; undefined when they cannot be read. */
  patched(patch: Patch): string[] | undefined;
  /** An existing file inside the workspace. */
  plan(path: string): Place;
  /** The top level of the git repository the path lies in, inside the workspace. */
  repo(path: string): Place;
  /** The text of a file inside the workspace, with its one path; for evidence. */
  text(path: string): { path: string; text: string } | { problem: string };
  /** Where a full path really points (links, letter case), workspace-relative, also when its end does not exist yet or is a glob; "../" = outside. `entry`: the last part itself, a link is not followed. */
  spot(full: string, entry?: boolean): string;
  /** The git repository a full path lies in, by the nearest .git above it; no git runs. undefined outside the workspace or in none. */
  owner(full: string, entry?: boolean): string | undefined;
  exists(full: string): boolean;
  /** The paths a glob stands for now; the path itself without a glob, with `**`, or when nothing matches. */
  matches(full: string): string[];
  /** Files a commit of a recorded repo has at or below these repo-relative paths ("" = all); undefined when git cannot tell. */
  tracked(repo: string, commit: string, paths: readonly string[]): string[] | undefined;
  /** Repo-relative paths whose state is in no commit, new files included, ignored ones and the notes of the repo not; undefined when git cannot tell. */
  unclean(repo: string): string[] | undefined;
  /** Files of commit `from`, notes left out, that are changed or gone in `to`; a renamed one is gone, also into the notes. undefined when git cannot tell. */
  changed(repo: string, from: string, to: string): string[] | undefined;
  /** SHA-256 of the exact bytes of a recorded plan; undefined when it is gone or its path now leads elsewhere. */
  digest(plan: string): string | undefined;
  /** When the file was last written, in milliseconds; undefined when it is gone or its path now leads elsewhere. */
  written(file: string): number | undefined;
  /** Commit a recorded repo stands on, one of notes alone passed over, a merge never; undefined without one (also when it holds only notes), or when the path is no longer that repository. */
  head(repo: string): string | undefined;
  /** How often the repo has gone to another commit, by its own log; it only grows. undefined when git cannot tell. */
  moves(repo: string): string | undefined;
  /** The full id of a commit of a recorded repo, from its full or short id; undefined for one that changes only notes. */
  commit(repo: string, id: string): string | undefined;
  /** True when `to` is `from` or comes after it; false also when either is unknown. Both full ids. */
  descends(repo: string, from: string, to: string): boolean;
}

/** Role -> persona ids (config gates.roles); an unknown or empty role holds nobody. */
export type Roles = Readonly<Record<string, readonly string[]>>;

/** `problem` = there is no result, which says nothing about the work; `running` = there will be one, the same call later gets it. */
export type CheckOutcome = { command: string; output: string; status: "passed" | "failed" } | { problem: string; running?: true };
/** The configured check of a repo on this commit, for the step the task stands at; each step has a run of its own. Returns at once. */
export type RunCheck = (repo: string, commit: string, step: { task: string; revision: number }) => CheckOutcome;

export interface GateDeps {
  store: GateStore;
  places: Places;
  clock: Clock;
  roles: Roles;
  /** The architecture gate: how an approved design reads (arch feature) and the repos it does not ask (config gates.architecture.exempt); without it, as in older test kits, no repo is asked. */
  design?: { approved(text: string): boolean; exempt: readonly string[] };
  /** createCheck of io/checks.ts for the tools, createKeptCheck for the hook, which runs none; without it no task is submitted and none passes. */
  check?: RunCheck;
  /** createKeptCheck, for the report of a held task: how the checks ended last, also one that gave no verdict. */
  last?: RunCheck;
  /** What the spawned children of a task used, by every log there is (spawn feature, taskSpend); without it no usage is tracked. */
  spent?: (task: string) => { tokens: number; runs: number; unknownRuns: number };
  /** Config gates.softTokens: the status warns over it. */
  softTokens?: number;
  /** Infra createOpenPage, connected when the tools are registered (GAT-05); without it no URL verifies a claim. */
  page?: OpenPage;
}

export interface Refusal {
  ok: false;
  code: "bad-id" | "not-allowed" | "no-plan" | "no-repo" | "no-architecture" | "unknown-task" | "conflict" | "stale" | "illegal-move" | "broken-record" | "store" | "plan-changed" | "no-check" | "check-running" | "check-failed" | "tests-changed" | "obsolete" | "bad-review" | "bad-evidence" | "no-screen";
  reason: string;
  /** What the caller can do next. */
  recover: string;
  /** Where the stored record stands, when it could be read. */
  revision?: number;
  gate?: Gate;
}

export type Result<T extends object = { record: TaskRecord }> = ({ ok: true } & T) | Refusal;
