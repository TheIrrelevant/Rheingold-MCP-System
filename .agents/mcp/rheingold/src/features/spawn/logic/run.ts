/*
 * ---metadata---
 * type: app-source
 * @description: Spawn run use cases: refuse while stopped or over a route cap, then log one row per run (failed runs too, with their reason class) in the readable table and one JSON line in the provider's log, and record a charge (a route with a cap stops at its cap; without a cap a charge writes the stop file). Pure over the spawn ports; the run time is handed in.
 * @layer: business
 * @depends: features/spawn/logic/ports.ts, log-entry.ts, budget.ts, route.ts, provider-log.ts, resume-persona.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the spawner gets the task, one the engine does not know is said (GAT-07b)
 */
import type { UsageSnapshot } from "../../../kernel/index.ts";
import { assertNotStopped, chargeCell, claudeRefusal, parseUsage, recordCharge, type SpawnNames } from "./budget.ts";
import { budgetCell, providerOf, type ChildProvider } from "./route.ts";
import { formatRow, LOG_HEAD } from "./log-entry.ts";
import type { ProviderLogStore, RunReport, Spawner, SpawnLogStore, SpawnStopStore } from "./ports.ts";
import { monthCharged, monthKey, parseLines, toLine } from "./provider-log.ts";
import { RESUME, resumedModel, resumedOrigin, resumedTask } from "./resume-persona.ts";

export interface SpawnDeps {
  names: SpawnNames;
  spawner: Spawner;
  log: SpawnLogStore;
  stop: SpawnStopStore;
  now: () => Date;
  /** Claude statusline snapshot: Claude children pass the same weekly check as the Agent tool (ADR 0017, rule 4). */
  usage?: UsageSnapshot;
  /** Per-provider JSON-line logs (ADR 0018 point 6); absent in older fakes. */
  providerLog?: ProviderLogStore;
  /** The canonical id of a task of the gate engine; undefined for anything else. */
  taskId?: (text: string) => string | undefined;
  /** Whether the gate engine has this task; `problem` = it has, and cannot read it. */
  taskState?: (id: string) => "open" | "unknown" | { problem: string };
}

/** Writes one spawn-log row for a finished run, records a charge, and passes the outcome through. */
function usageNow(deps: SpawnDeps) {
  return parseUsage(deps.usage?.read(), deps.now().getTime() / 1000);
}

/** A Claude child over the weekly budget or without readable usage is refused as a failed run (REL-03 AC3); otherwise the "before" cell. */
function claudeGate(deps: SpawnDeps, model: string | undefined): { before?: string; refused?: RunReport } {
  if (providerOf(model) !== "claude") return {};
  const usage = usageNow(deps);
  const failure = claudeRefusal(usage, deps.names);
  if (!failure) return { before: budgetCell("claude", usage) };
  const { family, route } = deps.spawner.routeOf?.(model) ?? { family: "claude", route: "claude" };
  return { refused: { status: "failed", modelId: model, family, route, provider: route, failure } };
}

/** What stops a run before it starts: the route's cap, then the Claude budget. */
function gate(deps: SpawnDeps, model: string | undefined): { before?: string; refused?: RunReport } {
  const capped = capStop(deps, model);
  return capped ? { refused: capped } : claudeGate(deps, model);
}

/** A failed result when the route's month of charges reached its cap (ADR 0018 point 6); nothing starts. */
function capStop(deps: SpawnDeps, model: string | undefined): RunReport | undefined {
  const route = deps.spawner.routeOf?.(model);
  if (!route?.capUsd || !deps.providerLog) return undefined;
  const spent = monthCharged(parseLines(deps.providerLog.read(route.route, monthKey(deps.now()))), route.route);
  if (spent < route.capUsd) return undefined;
  const raw = `${route.route} charged ${spent.toFixed(2)} USD this month, cap ${route.capUsd} USD (.agents/spawn-routes.md).`;
  return { status: "failed", modelId: model, family: route.family, route: route.route, provider: route.route, failure: { reason: "cap-reached", raw } };
}

/** What the log line has beside the outcome. */
interface RunNote {
  parentSession?: string;
  /** The run that started the child. */
  first?: boolean;
  taskId?: string;
}

/** One JSON line in the provider's log for every run. */
function logLine(deps: SpawnDeps, persona: string, task: string, outcome: RunReport, provider: string, { parentSession, first, taskId }: RunNote): void {
  const at = deps.now();
  deps.providerLog?.append(provider, monthKey(at), toLine({
    time: at.toISOString(),
    host: "mcp",
    parentSession,
    persona,
    runId: outcome.runId,
    mode: outcome.mode,
    first: first || undefined,
    family: outcome.family,
    model: outcome.modelId ?? "n/a",
    requested: outcome.requestedModel,
    route: outcome.route,
    provider,
    taskId,
    task,
    tokens: outcome.billedTokens,
    durationMs: outcome.durationMs,
    status: outcome.status ?? "done",
    reason: outcome.failure?.reason,
    estimatedUsd: outcome.estimatedUsd,
    chargedUsd: outcome.chargedCents ? outcome.chargedCents / 100 : undefined
  }));
}

export function logRun<T extends RunReport>(deps: SpawnDeps, persona: string, task: string, outcome: T, before?: string, parentSession?: string, first?: boolean, taskId?: string): T {
  const who = outcome.persona ?? persona;
  const model = outcome.modelId ?? "n/a";
  // The provider the route table picked (google has no prefix of its own in providerOf).
  const provider = (outcome.provider ?? providerOf(outcome.modelId)) as ChildProvider;
  const reason = outcome.failure ? ` (${outcome.failure.reason})` : "";
  deps.log.append(
    LOG_HEAD,
    formatRow({
      host: "mcp",
      provider,
      model,
      persona: who,
      task,
      before: before ?? budgetCell(provider, usageNow(deps)),
      after: budgetCell(provider, usageNow(deps)),
      tokens: outcome.billedTokens,
      durationMs: outcome.durationMs,
      result: `${outcome.status ?? "done"}${reason}, ${chargeCell(outcome.chargedCents)}`,
      at: deps.now()
    })
  );
  logLine(deps, who, task, outcome, provider, { parentSession, first, taskId });
  // A capped route stops at its cap; an uncapped route keeps the old stop file on any charge.
  if (!deps.spawner.routeOf?.(outcome.modelId)?.capUsd) {
    recordCharge(deps.stop, outcome.chargedCents, `${who} (${model}, agent ${outcome.agentId ?? "n/a"})`, deps.now(), deps.names.userName);
  }
  return outcome;
}

/** A blank model is no model: the checks and the run must see the same one (REL-03 review 1 F1). */
const named = (model: string | undefined): string | undefined => model?.trim() || undefined;

/** What the answer says of the task. A record that cannot be read stops the start: the child would only be held by it. */
function taskFields(deps: SpawnDeps, taskId: string | undefined): Pick<RunReport, "taskId" | "taskNote"> {
  if (!taskId) return {};
  const state = deps.taskState?.(taskId) ?? "open";
  if (typeof state === "object") throw new Error(`Nothing was started for ${taskId}: ${state.problem}`);
  return { taskId, ...(state === "unknown" ? { taskNote: `Counted for ${taskId}, not bound: the gate engine has no such task.` } : {}) };
}

export async function spawnChild(deps: SpawnDeps, request: Parameters<Spawner["spawn"]>[0]) {
  const { taskId: asked, ...rest } = request;
  const taskId = named(asked) && (deps.taskId ? deps.taskId(asked!.trim()) : asked!.trim());
  if (named(asked) && !taskId) throw new Error(`${JSON.stringify(asked)} is no task id; nothing was started. Name the step id, such as EDT-06, or leave taskId out.`);
  const about = taskFields(deps, taskId);
  const input = { ...rest, model: named(request.model), ...(taskId ? { taskId } : {}) };
  assertNotStopped(deps.stop, deps.names.userName);
  const { before, refused } = gate(deps, input.model);
  if (refused) return logRun(deps, input.persona, input.task, { ...refused, persona: input.persona }, undefined, input.parentSession, undefined, taskId);
  return { ...logRun(deps, input.persona, input.task, await deps.spawner.spawn(input), before, input.parentSession, true, taskId), ...about };
}

export async function resumeChild(deps: SpawnDeps, agentId: string, message: string, asked?: string) {
  const model = named(asked);
  assertNotStopped(deps.stop, deps.names.userName);
  // The spawner's record first, then the child's first logged model (after an MCP restart); with neither the adapter refuses it (spawn-agy-fixes F5).
  const recorded = deps.spawner.modelFor?.(agentId);
  const wanted = model ?? recorded ?? resumedModel(deps.providerLog, agentId, deps.now());
  // The record's persona, else the logged one, names a refused run and one the spawner stamped "resume" (SWP-04 review 1 F1, REL-03 F5).
  const origin = resumedOrigin(deps.providerLog, agentId, deps.now());
  const who = deps.spawner.personaFor?.(agentId) ?? origin?.persona ?? RESUME;
  // A child without a record and an origin, or without a model, goes straight to the adapter, which refuses it: waiting for a cap or a budget would not help it.
  const taskId = resumedTask(deps.providerLog, agentId, deps.now());
  const about = taskFields(deps, taskId);
  const { before, refused } = wanted && (recorded || origin) ? gate(deps, wanted) : {};
  if (refused) return logRun(deps, who, message, { ...refused, persona: who }, undefined, undefined, undefined, taskId);
  // A recorded child keeps its own model inside the spawner; only a logged model is passed on explicitly.
  const pass = model ?? (recorded ? undefined : wanted);
  const out = await deps.spawner.resume(agentId, message, pass, origin, ...(taskId ? [taskId] : []));
  // The persona that really ran (the spawner's record) is reported; "resume" is only the stamp of a run that named none.
  const ran = out.persona && out.persona !== RESUME ? out.persona : who;
  return { ...logRun(deps, ran, message, { ...out, persona: ran }, before, undefined, undefined, taskId), ...about };
}
