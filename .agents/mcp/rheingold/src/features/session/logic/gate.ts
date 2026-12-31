/*
 * ---metadata---
 * type: app-source
 * @description: Session start gate: the protocol text, the tools open before a persona, child marking, the first-prompt memory, a bare persona id as answer, the hard tool gate and the persona lock after persona_select. Pure over SessionPort, ChildMarker and a persona check.
 * @layer: business
 * @depends: kernel/types.ts, kernel/names.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-25
 * last-model: claude-opus-5-6
 * last-change: session_begin no longer repeats MEMORY.md
 */
import { NO_SESSION, opensSession, type AgentHost, type Verdict } from "../../../kernel/index.ts";
import type { GateDeps } from "./ports.ts";

/** The host helpers that stay open before a persona is chosen, beside the rheingold tools that start a session or read. */
const HELPERS = new Set(["ToolSearch", "AskUserQuestion"]);

/** Where to find the server on a host that lists it under another name than "rheingold"; none for the others. Cursor also connects it late. */
function serverLine(host?: AgentHost, folder = "<workspace folder>"): string | undefined {
  const listed = host === "cursor" ? `"project-0-${folder}-rheingold" (the number can differ)` : undefined;
  return listed && `On this host the rheingold server is listed as ${listed}. Not in the list? It is still connecting: wait a few seconds and look again, several times, before you say it is missing.`;
}

export function protocol(user: string, host?: AgentHost, folder?: string): string {
  const server = serverLine(host, folder);
  return [
    "RHEINGOLD SESSION PROTOCOL. This runs before anything else, whatever the user wrote, even an empty message.",
    "1. Call the rheingold MCP tool session_begin with your provider and model. If it is deferred, load it with ToolSearch first.",
    ...(server ? [`   ${server}`] : []),
    "   Pass memoryLoaded: true when MEMORY.md is already in your context (Claude Code imports it through CLAUDE.md).",
    `   It returns MEMORY.md, ${user}'s preferences (USER-PREFERENCES.md), the project MCP servers, the open handoffs, and the persona table.`,
    "2. Read MEMORY.md and the preferences from that payload and follow them all session. List the tools you have (host tools and MCP servers).",
    "3. Show the persona table and ask the user which persona to use. Then stop and wait for the answer.",
    "   Do not act on the user's message yet. Every other tool is blocked until a persona is selected.",
    "4. When the user names a persona, call persona_select with its id. Follow the instructions it returns."
  ].join("\n");
}

/** A closed list (GFU-06): a tool that is new stays shut until a persona is chosen. */
export const isOpenTool = (name: string): boolean => HELPERS.has(name) || opensSession(name);

/** A prompt that is just a persona id (optionally "persona: id") names the persona, so the gate works without the MCP. */
function personaAnswer(deps: GateDeps, prompt: string): string | undefined {
  // A spawned child carries the persona its parent chose as a marker.
  const id = deps.marker.parse(prompt) ?? prompt.trim().toLowerCase().replace(/^persona\s*[:=]?\s*/, "").replace(/\s+/g, "-");
  return /^[a-z0-9-]+$/.test(id) && deps.personaExists(id) ? id : undefined;
}

/** A launched child (or a marker the ChildMarker port accepts) marks the session as a child, once and for good. */
export function markChild(deps: GateDeps, id: string, prompt: string): void {
  if (!deps.session.read(id).child && (deps.child || deps.marker.parse(prompt))) {
    deps.session.patch(id, "session", "child", true);
  }
  // A child never calls session_begin; its spawner says which model it is, and a resume can change it (GAT-07b).
  const model = deps.marker.run?.(prompt)?.model;
  if (model && deps.session.read(id).begun?.model !== model) {
    deps.session.patch(id, "session", "begun", { provider: model.split("/")[0], model });
  }
}

/** User prompt: before a persona is chosen, keep the first real prompt and return the protocol context. */
export function onPrompt(deps: GateDeps, id: string, prompt: string, host?: AgentHost): string | undefined {
  const state = deps.session.read(id);
  if (state.persona) {
    return undefined;
  }
  const answer = personaAnswer(deps, prompt);
  if (answer && deps.marker.parse(prompt)) {
    switchPersona(deps, id, answer);
    return "Persona " + answer + " is locked for this child. Follow the parent task directly. Reply in Turkish.";
  }
  if (answer) {
    return [
      onPersonaSelected(deps, id, answer),
      `The user chose ${answer}. Call persona_select with "${answer}" to load the identity and skills.`,
      `If the rheingold MCP is not connected, read .agents/personas/${answer}/identity.md, MEMORY.md and USER-PREFERENCES.md directly instead.`
    ].join("\n");
  }
  if (state.firstPrompt === undefined && prompt.trim()) {
    deps.session.patch(id, "session", "firstPrompt", prompt.trim().slice(0, 2000));
  }
  return protocol(deps.userName, host, deps.folder);
}

/** Hard gate: every tool except the open ones is denied until a persona is selected. */
export function gateTool(deps: Pick<GateDeps, "session" | "folder">, id: string, toolName: string, host?: AgentHost): Verdict {
  if (deps.session.read(id).persona || isOpenTool(toolName)) {
    return { allow: true };
  }
  if (id === NO_SESSION) {
    return { allow: false, reason: `Session protocol: this host sent no session id, so no persona can be kept and ${toolName} stays blocked. Tell the user; a new session of the host usually sends one.` };
  }
  const server = serverLine(host, deps.folder);
  return {
    allow: false,
    reason: `Session protocol first. ${toolName} is blocked until a persona is selected: call session_begin, ask the user for a persona, then call persona_select.${server ? ` ${server}` : ""}`
  };
}

/** After persona_select: lock the persona and return what the agent must do next. */
/** The one writer of the session persona; the modes feature gets it as a port (ADR 0007). */
export function switchPersona(deps: Pick<GateDeps, "session">, id: string, persona: string | undefined): void {
  deps.session.patch(id, "session", "persona", persona);
}

export function onPersonaSelected(deps: GateDeps, id: string, personaId: string): string | undefined {
  if (!/^[a-z0-9-]+$/.test(personaId) || !deps.personaExists(personaId)) {
    return undefined;
  }
  const state = deps.session.read(id);
  deps.session.patch(id, "session", "persona", personaId);
  const steps = [
    `Persona ${personaId} is locked for this session. Operate as this persona from now on.`,
    "Report the persona skills from the persona_select payload: which are available and which are missing.",
    "Read masterplan.md from the persona_select payload (field plan). Show first the recurring work due today (plan.recurring.due), then the Now items, then Next briefly. Use the calendar field (next 3 days) to place the work around fixed appointments.",
    "Then tell the user, in their language, that you are ready for the task."
  ];
  // Once: a later switch does not bring the first message back (REL-02 AC1).
  if (state.firstPrompt && !state.persona) {
    steps.push(`The user's first message was: "${state.firstPrompt}". Remind them of it and ask before starting on it.`);
  }
  return steps.join("\n");
}
