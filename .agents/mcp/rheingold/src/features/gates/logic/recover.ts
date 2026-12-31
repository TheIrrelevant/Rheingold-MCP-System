/*
 * ---metadata---
 * type: app-source
 * @description: Finds the task of a session whose own record was lost (GAT-05c, AC5). Every binding leaves a note beside the task records, one per session, so a reviewer who only selected a task is found too, a fault is told from no binding, and a session without a task costs one look.
 * @layer: business
 * @depends: features/gates/logic/ports.ts, features/gates/logic/tasks.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a note per session, no search in the histories (GAT-05c review 1)
 */
import type { GateDeps } from "./ports.ts";
import { taskStatus } from "./tasks.ts";

/** What is kept of a binding outside the session's own record. */
export const sessionNote = (session: string, task: string): string => `${JSON.stringify({ session, task })}\n`;

export type Lost = { task: string } | { problem: string } | undefined;

/** The unfinished task this session was bound to last; `problem` = there is a note and it cannot be read; undefined = it had none. */
export function lostTask(deps: Pick<GateDeps, "store">, session: string): Lost {
  let task: unknown;
  try {
    const text = deps.store.sessions?.read(session);
    if (text === undefined) return undefined;
    const note = JSON.parse(text) as { session?: unknown; task?: unknown } | null;
    task = note?.session === session ? note.task : undefined;
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
  if (typeof task !== "string") return { problem: "its note names no task" };
  const status = taskStatus(deps, task);
  // One whose record is gone or broken is bound all the same: the write rule then holds the session and says why.
  return status.ok && status.task.gate === "done" ? undefined : { task };
}
