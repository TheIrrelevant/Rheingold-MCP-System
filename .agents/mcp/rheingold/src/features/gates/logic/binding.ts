/*
 * ---metadata---
 * type: app-source
 * @description: Which task a session works on (GAT-05a): the session keeps only the task id, everything else is read from the task record each time. A gate write the engine accepted binds, a status read never does. A session without a task is free and no gate record is read for it; a bound one whose task cannot be told for certain is held, with the way back.
 * @layer: business
 * @depends: kernel/session-view.ts, kernel/ports.ts, features/gates/logic/ports.ts, record.ts, recover.ts, tasks.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: a lead opens a lost task again (GRL-01)
 */
import type { SessionPort } from "../../../kernel/index.ts";
import type { GateDeps, Refusal } from "./ports.ts";
import { taskId, type TaskRecord } from "./record.ts";
import { sessionNote } from "./recover.ts";
import { refuse, taskStatus } from "./tasks.ts";

export type Binding =
  | { kind: "free" }
  | { kind: "bound"; record: TaskRecord }
  /** Bound, but to a task that cannot be told: nothing may be written until it can. */
  | { kind: "held"; task: string; reason: string; recover: string };

/** The task of a session with this `gateTask`. */
export function bindingOf(deps: Pick<GateDeps, "store" | "places">, task: string | undefined): Binding {
  if (task === undefined) return { kind: "free" };
  const held = (reason: string, recover: string): Binding => ({ kind: "held", task, reason, recover });
  const status = taskStatus(deps, task);
  if (!status.ok) {
    return status.code === "unknown-task"
      ? held(`its record ${deps.store.file(task)} is missing.`, `Tell the user, who can put the file back; or a team lead opens ${task} again with gate_open, its plan and repos. A developer selects another open task the same way.`)
      : held(status.reason, status.recover);
  }
  // A repo that moved, lost its .git or lies in another one now: which files are the task's is no longer clear. A done task limits no file.
  const lost = status.task.gate === "done" ? [] : status.task.repos.map((r) => r.path).filter((path) => {
    const at = deps.places.repo(path);
    return !("path" in at) || at.path !== path;
  });
  if (lost.length) return held(`${lost.join(", ")} is no longer the git repository the task was opened with.`, "Tell the user; when the repository is back at its place, the work goes on. gate_status still answers.");
  return { kind: "bound", record: status.task };
}

/** Why this session cannot turn to `task` now: it wrote the code of another one that is not done. */
export function switchProblem(deps: Pick<GateDeps, "store">, current: string | undefined, session: string, task: string): Refusal | undefined {
  if (current === undefined || taskId(task) === current) return undefined;
  const status = taskStatus(deps, current);
  if (!status.ok) return status.code === "unknown-task" ? undefined : refuse("conflict", `This session works on ${current}, and that task cannot be read: ${status.reason}`, status.recover);
  const { author, gate } = status.task;
  if (gate === "done" || author?.session !== session) return undefined;
  return refuse("conflict", `This session is the author of ${current}, which is ${gate}, not done.`, `Finish ${current} first, or do the other task in a session of its own.`);
}

/** After an accepted write: the session works on this task. Returns what to tell the caller when that could not be kept. */
export function bind(deps: Pick<GateDeps, "store">, port: SessionPort, session: string, task: string): string | undefined {
  const id = taskId(task);
  let other: Refusal | undefined;
  try {
    const note = id === undefined ? "" : sessionNote(session, id);
    if (id !== undefined && (port.read(session).gateTask !== id || deps.store.sessions?.read(session) !== note)) {
      // Decided again inside the change: another server process may have started a task for this session meanwhile.
      // The note is written in there too, so the two never name different tasks.
      port.patch(session, "gates", "gateTask", (now) => {
        other = switchProblem(deps, now, session, id);
        if (other) return now;
        deps.store.sessions?.write(session, note);
        return id;
      });
    }
    if (other) return `The gate took the call, but this session stays with its task: ${other.reason} ${other.recover}`;
    return undefined;
  } catch (error) {
    return `The gate took the call, but this session could not be bound to ${id}: ${error instanceof Error ? error.message : String(error)}. Do not write files; call gate_open again with the same inputs, or tell the user.`;
  }
}
