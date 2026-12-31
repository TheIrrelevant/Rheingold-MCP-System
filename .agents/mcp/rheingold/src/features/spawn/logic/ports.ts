/*
 * ---metadata---
 * type: app-source
 * @description: Ports of the spawn feature: Spawner (the child runner), SpawnLogStore (append-only run table) and SpawnStopStore (the charge stop file). Adapters live in features/spawn/io.ts and external.ts.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: RunReport.resumeHint (BUG-05)
 */

/** What a finished child run reports (the fields the log and the stop rule read; the rest passes through). */
export interface RunReport {
  agentId?: string;
  /** The provider's run id (@rheingold/spawn RunOutcome.runId); logged so resume can find the child. */
  runId?: string;
  modelId?: string;
  /** The catalog id that was asked for, when it may differ from the release in modelId (REL-03 AC1). */
  requestedModel?: string;
  /** The permission mode the run had; logged so a resume after a restart restores it (REL-02 AC3). */
  mode?: "agent" | "plan";
  durationMs?: number;
  status?: string;
  persona?: string;
  /** The task the run was logged for (GAT-07). */
  taskId?: string;
  /** Says that the gate engine does not know the task, so the child is counted and not bound (GAT-07b). */
  taskNote?: string;
  billedTokens?: number;
  chargedCents?: number;
  /** Model family, route and provider the run took (ADR 0018). */
  family?: string;
  route?: string;
  provider?: string;
  /** On status "failed": reason class, the CLI's own words, reset time (ADR 0018 point 5). */
  failure?: { reason: string; raw: string; resetAt?: string };
  /** On status "failed": the sentence the user can say to switch the family's route. */
  switchHint?: string;
  /** On a run stopped at the time limit whose child is known: how to get its report. */
  resumeHint?: string;
  /** List-price estimate reported by a subscription CLI; logged only. */
  estimatedUsd?: number;
}

/** Route facts of a model id under the current table (for the cap check before a run). */
export interface RouteInfo {
  family: string;
  route: string;
  capUsd?: number;
}

/** Per-provider JSON-line logs (.agents/logs/spawn/<provider>/<YYYY-MM>.jsonl). Never throws. */
export interface ProviderLogStore {
  append(provider: string, month: string, line: string): void;
  read(provider: string, month: string): string | undefined;
  /** The months ("YYYY-MM") that have a log; absent in older fakes. */
  months?(provider: string): string[];
}

/** The route table text (.agents/spawn-routes.md); undefined when the file is missing. */
export type RouteSource = () => string | undefined;

export interface SpawnRequest {
  persona: string;
  task: string;
  model?: string;
  mode?: "agent" | "plan";
  parentSession?: string;
  /** Task of the gate engine the run counts for; its child is bound to it (GAT-07b). */
  taskId?: string;
}

/** The first logged run of a child: who it is and what it may do (REL-02 AC3). */
export interface ChildOrigin {
  persona: string;
  provider: string;
  /** Missing on lines written before the mode was logged; the child then resumes read-only. */
  mode?: "agent" | "plan";
  /** The logged start of its first task (at most TASK_MAX characters). */
  task?: string;
}

/** Runs children; `allowPaid` is never offered. */
export interface Spawner {
  modelFor?(agentId: string): string | undefined;
  /** Persona of a child on record; absent on fakes. */
  personaFor?(agentId: string): string | undefined;
  /** The route a model id takes now, undefined when it names no family; absent on fakes. */
  routeOf?(model: string | undefined): RouteInfo | undefined;
  spawn(input: SpawnRequest): Promise<RunReport>;
  /** `origin` stands in for a record the spawner lost; with neither, the child is refused before any run. */
  resume(agentId: string, message: string, model?: string, origin?: ChildOrigin, taskId?: string): Promise<RunReport>;
  models(): Promise<unknown>;
  status(): Promise<unknown>;
}

/** The spawn log table; `head` is written first when the file has no table yet. Never throws. */
export interface SpawnLogStore {
  append(head: string, row: string): void;
}

/** The stop file that halts spawning after a charged run. */
export interface SpawnStopStore {
  /** Workspace-relative path, named in messages. */
  readonly path: string;
  exists(): boolean;
  read(): string | undefined;
  write(text: string): void;
}

/** The route-switch log (ADR 0018 point 4): one JSON line per allowed switch. Never throws. */
export interface RouteSwitchLog {
  append(line: string): void;
}
