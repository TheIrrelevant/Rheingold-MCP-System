/*
 * ---metadata---
 * type: app-source
 * @description: Author of a written record (audit S4). The hook sees the exact session of every call, the MCP server does not (one process can serve several conversations, and it restarts). So the hook keeps provider and model of session_begin beside the persona it locked and lets handoff_write pass only with its own session id; the server stamps the record of that id. No record, or one that disagrees with the server's memory, gives one recovery instruction and no write.
 * @layer: business
 * @depends: kernel/types.ts, kernel/ports.ts, features/session/logic/begin.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the model of a child stands (GAT-07b)
 */
import { NO_SESSION, type SessionView, type Verdict } from "../../../kernel/index.ts";
import type { Run } from "./begin.ts";
import type { GateDeps } from "./ports.ts";

export interface Stamp {
  model?: string;
  persona?: string;
  /** Set when the author is not certain; the caller writes nothing and returns this text. */
  problem?: string;
}

const named = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** After session_begin was let through: the model of this session, for every later record. A blank one is no model and clears an earlier one. */
export function noteBegin(deps: Pick<GateDeps, "session">, id: string, input: Record<string, unknown>): void {
  const { provider, model } = input;
  // What its spawner said of a child stands; only its next prompt changes it (GAT-07b review 1 F3).
  const { child, begun } = deps.session.read(id);
  if (child && begun) return;
  deps.session.patch(id, "session", "begun", named(provider) && named(model) ? { provider, model } : undefined);
}

const RECOVER = "Call session_begin with your provider and model, then persona_select with the persona the user chose, and repeat this call with this session's id.";
const problem = (why: string): Stamp => ({ problem: `Nothing was written: ${why}. ${RECOVER}` });

/** Before a tool that writes a record under its caller's name (handoff_write, the gate tools): a known session, with a persona and a model of its own, that names itself. */
export function checkAuthor(deps: Pick<GateDeps, "session">, id: string, input: Record<string, unknown>, tool = "handoff_write"): Verdict {
  const deny = (reason: string): Verdict => ({ allow: false, reason: `${reason} (rule session-gate, handoff author)` });
  if (id === NO_SESSION) return deny(`This host sent no session id, so ${tool} has no certain author. Nothing was written; tell the user.`);
  const own = deps.session.read(id);
  if (!own.persona || !named(own.begun?.model)) return deny(`Nothing was written: this session has no ${own.persona ? "model" : "persona"} on record. ${RECOVER}`);
  return input.session === id ? { allow: true } : deny(`${tool} needs this session's own id. Call it again with session "${id}".`);
}

/**
 * `records` = the hook's records of the session the note names, one per host. Only a record with its own session_begin is an
 * author: one carried over from before the host keys has none, and the server's memory may be of another conversation.
 */
export function sessionStamp(run: Run, records: readonly SessionView[]): Stamp {
  const authors = records.flatMap(({ persona, begun }) => (persona && begun && named(begun.model) ? [{ persona, ...begun }] : []));
  const [first] = authors;
  if (!first) return problem("the hooks hold no persona with a model for this session");
  if (authors.some((a) => a.persona !== first.persona || a.model !== first.model || a.provider !== first.provider)) {
    return problem(`the hooks hold different authors for this session (${authors.map((a) => `${a.persona} on ${a.model}`).join(", ")})`);
  }
  const memory = run.state;
  if (memory.begun && memory.persona && memory.persona !== first.persona) {
    return problem(`the MCP server holds persona ${memory.persona}, the hooks hold ${first.persona}`);
  }
  return { model: first.model, persona: first.persona };
}
