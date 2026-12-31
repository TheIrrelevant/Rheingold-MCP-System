/*
 * ---metadata---
 * type: app-source
 * @description: What a persona_select call may change (audit S4): a call the host reports as failed keeps the persona, a switch away from the locked persona needs the user to name the new one in the same prompt, and the start instructions come once. A missing response is no failure, because some hosts send none.
 * @layer: business
 * @depends: kernel/types.ts, features/session/logic/gate.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-02 AC1)
 */
import type { Verdict } from "../../../kernel/index.ts";
import { onPersonaSelected } from "./gate.ts";
import type { GateDeps } from "./ports.ts";

/**
 * Did the call fail? The success payload says `"ready": true`; any other answer is a failure, whatever its words.
 * A host that sends no answer at all reports none. The way out of a wrong "failed" is a persona id typed by the user.
 */
export function selectionFailed(response: unknown): boolean {
  if (response === undefined || response === null) return false;
  const flags = response as { isError?: unknown; is_error?: unknown };
  if (flags.isError === true || flags.is_error === true) return true;
  const text = typeof response === "string" ? response : JSON.stringify(response);
  return !/^(""|\{\}|\[\])?$/.test(text.trim()) && !/\\*"ready\\*"\s*:\s*true/.test(text);
}

/** User prompt in a session with a persona: keeps which personas the user names, for this prompt only. */
export function notePersonas(deps: GateDeps, id: string, prompt: string): void {
  const state = deps.session.read(id);
  if (!deps.personasNamed || !state.persona || state.child) return;
  const named = deps.personasNamed(prompt);
  if (named.length > 0) deps.session.patch(id, "session", "personaAsked", named);
}

/** Before persona_select: the first choice and the locked persona pass; another one only when the user named it in this prompt. */
export function checkSwitch(deps: GateDeps, id: string, personaId: string): Verdict {
  const state = deps.session.read(id);
  if (!deps.personasNamed || !state.persona || state.persona === personaId || !deps.personaExists(personaId)) return { allow: true };
  if (state.personaAsked?.includes(personaId)) return { allow: true };
  const how = state.child
    ? "The parent chose this child's persona; keep it."
    : `A switch needs ${deps.userName}'s own message to name the persona (its id, such as ${personaId}). If ${deps.userName} asked for it, ask for a message with that name; otherwise keep ${state.persona}.`;
  return { allow: false, reason: `Persona ${state.persona} is locked for this session (rule session-gate, persona switch). ${how}` };
}

/** After persona_select: lock the persona, or say once how to get back to the locked one. */
export function onPersonaTool(deps: GateDeps, id: string, personaId: string, response: unknown): string | undefined {
  const { persona } = deps.session.read(id);
  if (persona === undefined) {
    return selectionFailed(response)
      ? `persona_select reported no success, no persona is locked. Fix the reported cause and call it again, or ask ${deps.userName} to type the persona id alone.`
      : onPersonaSelected(deps, id, personaId);
  }
  if (selectionFailed(response)) {
    return `persona_select failed, persona ${persona} stays locked. Call session_begin, then persona_select with "${persona}".`;
  }
  // The locked persona again: its instructions came with the lock, and the payload carries the next step.
  if (persona === personaId) return undefined;
  if (!checkSwitch(deps, id, personaId).allow) {
    return `Persona ${persona} stays locked; the switch to ${personaId} was not asked for. Call persona_select with "${persona}" so the MCP server agrees.`;
  }
  return onPersonaSelected(deps, id, personaId);
}
