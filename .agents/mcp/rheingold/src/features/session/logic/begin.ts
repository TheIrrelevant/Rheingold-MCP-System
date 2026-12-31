/*
 * ---metadata---
 * type: app-source
 * @description: session_begin and persona_select payloads (F7): the run state of this MCP process (provider, model, persona), and the workspace sources read through the BeginSources port (personas with their role, tools, MCP servers, handoffs, MEMORY, preferences, identity, plan, calendar). Pure.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-25
 * last-model: claude-opus-5-6
 * last-change: session_begin no longer repeats MEMORY.md
 */

/** What session_begin and persona_select read; wired in src/plugins.ts from the workspace, handoff and plan features. */
export interface BeginSources {
  personas(): unknown;
  workspaceTools(): unknown;
  mcpServers(): unknown;
  openHandoffs(): unknown;
  /** Workspace files evicted to iCloud (dataless); undefined when the probe could not run. */
  evicted(): { count: number; sample: string[]; more: boolean } | undefined;
  memory(): string;
  preferences(): string | null;
  /** The persona's identity.md; throws for an unknown persona. */
  identity(id: string): string;
  personaSkills(id: string): unknown;
  plan(): unknown;
  calendar(days: number): unknown;
}

export interface RunState {
  begun: boolean;
  provider: string;
  model: string;
  persona: string | null;
}

/** The in-process session of this MCP server; `current` stamps handoff notes. */
export function createRunState() {
  const state: RunState = { begun: false, provider: "", model: "", persona: null };
  return {
    state,
    current: (): { model?: string; persona?: string } => ({ model: state.model || undefined, persona: state.persona ?? undefined }),
    reset: (): void => {
      state.begun = false;
      state.provider = "";
      state.model = "";
      state.persona = null;
    }
  };
}

export type Run = ReturnType<typeof createRunState>;

export function beginSession(src: BeginSources, run: Run, provider: string, model: string, memoryLoaded = false): string {
  run.state.begun = true;
  run.state.provider = provider;
  run.state.model = model;
  run.state.persona = null;
  const evicted = src.evicted();
  const warn = evicted && evicted.count > 0
    ? `First warn the user: ${evicted.count}${evicted.more ? "+" : ""} workspace files or folders are evicted to iCloud (dataless, see field evicted); tools that read them can hang. Fix: Finder > Download Now on them, or reinstall / re-clone. `
    : "";
  return JSON.stringify(
    {
      ready: false,
      provider,
      model,
      ...(warn ? { evicted } : {}),
      next: warn + "List your tools, mention any open handoffs, show the persona table, and ask the user which persona to use. Wait for the answer, then call persona_select. Do not start task work before that.",
      tools: ["session_begin", "persona_select", "experience_search", "experience_add", "handoff_read", "handoff_write", "plan_calendar_sync", "calendar_read", "session_end"],
      personas: src.personas(),
      workspaceTools: src.workspaceTools(),
      mcpServers: src.mcpServers(),
      openHandoffs: src.openHandoffs(),
      memory: memoryLoaded ? "Already in context (memoryLoaded). MEMORY.md is the workspace authority." : src.memory(),
      preferences: src.preferences() ?? "USER-PREFERENCES.md is missing; follow MEMORY.md."
    },
    null,
    2
  );
}

export function selectPersona(src: BeginSources, run: Run, personaId: string): string {
  if (!run.state.begun) {
    throw new Error("Call session_begin before persona_select.");
  }
  const identity = src.identity(personaId);
  const payload = JSON.stringify(
    {
      ready: true,
      provider: run.state.provider,
      model: run.state.model,
      persona: personaId,
      skills: src.personaSkills(personaId),
      next: "Report the available and missing persona skills. Show the plan in this order: first plan.recurring.due (recurring daily, weekly, monthly work due today, with plan.recurring.today; flag plan.recurring.invalid lines), then the Now items of plan.text, then Next briefly. Read calendar.events (today and the next 2 days, all calendars): name fixed appointments and order the work around them (for example checks before a 15:00 meeting, posts in the background). If calendar.ok is false, say so in one line. Then tell the user, in their language, that you are ready for the task.",
      plan: src.plan(),
      calendar: src.calendar(3),
      identity
    },
    null,
    2
  );
  // Only a selection that returns counts: a source that throws leaves the earlier persona (REL-02 AC1).
  run.state.persona = personaId;
  return payload;
}
