/*
 * ---metadata---
 * type: app-source
 * @description: Kernel types shared by every hook rule and host: Verdict (with ALLOW / deny helpers), Host, Payload, Outcome. Pure, no imports.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: Outcome.notice (GAT-01b)
 */

export type Verdict = { allow: true } | { allow: false; reason: string };

export const ALLOW: Verdict = { allow: true };

export function deny(reason: string): Verdict {
  return { allow: false, reason };
}

export type Host = "claude" | "cursor" | "agy";

export interface Payload {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  prompt?: string;
  tool_response?: unknown;
  tool_output?: unknown;
  result_json?: unknown;
  cwd?: string;
  transcript_path?: string;
  /** Cursor (and possibly other hosts) send the model id of the turn. */
  model?: string;
  /** Cursor sends its open folders instead of cwd. */
  workspace_roots?: unknown;
  session_id?: string;
  conversation_id?: string;
  cursor_version?: string;
  command?: string;
  /** Claude sub-agent calls carry these; agent_type is the subagent_type the agent was spawned with. */
  agent_id?: string;
  agent_type?: string;
}

/** A check that failed on an event: the rule or store, and its first message. */
export interface Failure {
  source: string;
  message: string;
}

/** What a hook run decided: a verdict for pre-tool events, or context to add for the others. */
export type Outcome = (
  | { kind: "verdict"; verdict: Verdict }
  | { kind: "context"; text?: string }
  | { kind: "stop"; text?: string }
) & {
  /** Failed checks of this event, one per source, shown to the user; never a decision (GAT-01b). */
  failed?: readonly Failure[];
};
