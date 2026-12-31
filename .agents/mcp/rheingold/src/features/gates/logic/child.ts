/*
 * ---metadata---
 * type: app-source
 * @description: A spawned child and its task (GAT-07b, ADR 0022 amendment 2): it is bound by what its spawner says, it reads its task and gives a verdict or UX evidence, and a bound session starts and resumes children only for its own task.
 * @layer: business
 * @depends: kernel/index.ts, features/gates/logic/binding.ts, features/gates/logic/ports.ts, features/gates/logic/record.ts, features/gates/logic/tasks.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-07b)
 */
import { ALLOW, deny, type SessionPort, type SessionView, type Verdict } from "../../../kernel/index.ts";
import { bind, bindingOf } from "./binding.ts";
import type { GateDeps } from "./ports.ts";
import { taskId } from "./record.ts";
import { taskStatus } from "./tasks.ts";

type Input = Readonly<Record<string, unknown>>;
const idOf = (value: unknown): string | undefined => (typeof value === "string" ? taskId(value) : undefined);

/** The spawn tools that start a run, as the hosts name rheingold tools. */
const SPAWNS = /^(?:(?:mcp_+)?rheingold[^a-z]+|MCP:)(spawn_agent|spawn_resume)$/i;
export const spawnCall = (tool: string): string | undefined => SPAWNS.exec(tool)?.[1].toLowerCase();

/** Every gate tool, the reading one too, as the hosts name rheingold tools. */
const GATE_TOOLS = /^(?:(?:mcp_+)?rheingold[^a-z]+|MCP:)(gate_[a-z_]+)$/i;
export const anyGateCall = (tool: string): string | undefined => GATE_TOOLS.exec(tool)?.[1].toLowerCase();

/** What a child may write: opening, moving and fixing stay with the session that commits. */
const CHILD_CALLS: ReadonlySet<string> = new Set(["gate_submit_review", "gate_submit_ux"]);

/** Binds a child to the task its spawner named. A task without a record leaves it as it is: counted, not bound. Returns what to tell it. */
export function bindChild(deps: Pick<GateDeps, "store" | "places">, port: SessionPort, session: string, named: string): string | undefined {
  const id = taskId(named);
  if (id === undefined) return undefined;
  const status = taskStatus(deps, id);
  if (!status.ok && status.code === "unknown-task") return undefined;
  // First the record alone: a note that cannot be written must not leave the child without its rules.
  port.patch(session, "gates", "gateTask", id);
  const problem = bind(deps, port, session, id);
  return [`Gates: this child works on ${id}, and the rules of that task hold for it. gate_status shows them.`, problem].filter(Boolean).join(" ");
}

/** The gate call of a child. */
export function childCall(state: Readonly<SessionView>, call: string, input: Input): Verdict {
  const { gateTask } = state;
  if (call === "gate_status") {
    return gateTask === undefined || idOf(input.task) === gateTask ? ALLOW : deny(`Gates: this child works on ${gateTask} and reads no other task. Call gate_status for ${gateTask}.`);
  }
  if (!CHILD_CALLS.has(call)) return deny(`Gates: ${call} is not for a spawned child; the session that started it opens, moves and fixes the task. Nothing was changed. Put what you did or found into your report.`);
  if (gateTask === undefined) return deny("Gates: this child was started for no open task, so it has nothing to submit. Nothing was changed. Put it into your report.");
  return idOf(input.task) === gateTask ? ALLOW : deny(`Gates: this child works on ${gateTask} and submits nothing for another task. Nothing was changed.`);
}

/** A bound session's spawn_agent or spawn_resume. `startedFor` = the task a child was started for, by the spawn logs. */
export function spawnVerdict(deps: Pick<GateDeps, "store" | "places">, state: Readonly<SessionView>, call: string, input: Input, startedFor?: (agentId: string) => string | undefined): Verdict {
  const { gateTask } = state;
  if (gateTask === undefined) return ALLOW;
  const binding = bindingOf(deps, gateTask);
  if (binding.kind === "bound" && binding.record.gate === "done") return ALLOW;
  // The child would be started free of a task this session is held by (review 1 F1).
  if (binding.kind === "held") return deny(`Gates: this session works on ${binding.task}, but ${binding.reason} No child is started or resumed until that is clear. ${binding.recover}`);
  if (call === "spawn_agent") {
    return idOf(input.taskId) === gateTask ? ALLOW : deny(`Gates: this session works on ${gateTask}, so its children do too. Nothing was started. Repeat the call with taskId "${gateTask}".`);
  }
  const own = typeof input.agentId === "string" ? startedFor?.(input.agentId.trim()) : undefined;
  return own === gateTask ? ALLOW : deny(`Gates: this session works on ${gateTask}, and that child was started for ${own ?? "no task"}. Nothing was started. Start a new child with spawn_agent and taskId "${gateTask}".`);
}
