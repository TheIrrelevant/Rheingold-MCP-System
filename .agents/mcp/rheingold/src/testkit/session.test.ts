/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests, moved from src/session.ts in S11b): Shim: session_begin / persona_select payloads moved to src/features/session/logic/begin.ts (pilot S7b); the server registers them through the session plugin. Keeps the old root-based API and its own run state for catalog.test.ts.
 * last-updated: 2026-12-25
 * last-model: claude-opus-5-6
 * last-change: session_begin no longer repeats MEMORY.md
 */
import * as session from "../features/session/index.ts";
import { listPersonas, listProjectMcpServers, personaSkills, readMemory, readPersonaIdentity, readPreferences } from "./catalog.test.ts";
import { readCalendar } from "./calendar.test.ts";
import { listOpenHandoffs } from "./handoff.test.ts";
import { readPlan } from "./plan.test.ts";
import { listWorkspaceTools } from "./workspace-tools.test.ts";

const run = session.createRunState();

const sources = (root: string): session.BeginSources => ({
  personas: () => listPersonas(root),
  workspaceTools: () => listWorkspaceTools(root),
  mcpServers: () => listProjectMcpServers(root),
  openHandoffs: () => listOpenHandoffs(root),
  evicted: () => undefined,
  memory: () => readMemory(root),
  preferences: () => readPreferences(root),
  identity: (id) => readPersonaIdentity(root, id),
  personaSkills: (id) => personaSkills(root, id),
  plan: () => readPlan(root),
  calendar: (days) => readCalendar(days)
});

/** Model and persona of the running session, stamped onto handoff notes. */
export const currentSession = (): { model?: string; persona?: string } => run.current();

export const resetSession = (): void => run.reset();

export const beginSession = (root: string, provider: string, model: string, memoryLoaded = false): string =>
  session.beginSession(sources(root), run, provider, model, memoryLoaded);

export const selectPersona = (root: string, personaId: string): string => session.selectPersona(sources(root), run, personaId);
