/*
 * ---metadata---
 * type: app-source
 * @description: Plugin lists of the rheingold runtime (RULE.md 3, ADR 0009): TOOL_GROUPS in registration order, one line per plugin (// plugin:<id>), with the adapter wiring. Removing a line removes that tool group and nothing else. HOOK_RULES (ADR 0004) live in plugins/hooks.ts and are re-exported here.
 * @layer: entry
 * @depends: kernel/plugin.ts, features/comfy/index.ts, kernel/hook-rule.ts, hosts/index.ts, infra/index.ts, features/<name>/index.ts, features/example-app.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { scopeTemp, type AgentHost, type Ctx, type Infra, type PluginFactory, type SessionReceipt, type ToolGroup, type ToolServer } from "./kernel/index.ts";
import * as agency from "./features/agency/index.ts";
import * as comfy from "./features/comfy/index.ts";
import * as experience from "./features/experience/index.ts";
import * as gates from "./features/gates/index.ts";
import * as handoff from "./features/handoff/index.ts";
import * as ideas from "./features/ideas/index.ts";
import * as plan from "./features/plan/index.ts";
import * as spawn from "./features/spawn/index.ts";
import * as workspace from "./features/workspace/index.ts";
import * as session from "./features/session/index.ts";
import { gatesTools, taskState } from "./plugins/gates.ts";
import { createSharedFiles, createTempStore, createUsageSnapshot, defaultUsagePath, findEvicted } from "./infra/index.ts";

export { gatesHook } from "./plugins/gates.ts";
export { HOOK_RULES, hookEngine, hookInfra } from "./plugins/hooks.ts";

/** The features type their server as the SDK's McpServer; the kernel only knows the structural ToolServer. */
const mcp = (server: ToolServer) => server as unknown as McpServer;

/** The in-process session of this MCP server: session_begin / persona_select set it, handoff notes are stamped with it. */
const run = session.createRunState();

const HOSTS: readonly AgentHost[] = ["claude", "cursor", "codex", "agy"];

/** The hooks' session records, one store per host. */
const sessionRecords = (ctx: Ctx) => HOSTS.map((host) => session.createSessionStore(scopeTemp(createTempStore(), ctx.hash, host), ctx.log));

/** Who writes for session `id`: the hooks' record of it, read per call, so a restart or a shared server process changes nothing (REL-02 AC2). */
function author(ctx: Ctx, id: string): session.Stamp {
  return session.sessionStamp(run, sessionRecords(ctx).map((records) => records.read(id)));
}

/** What the hooks saw session `id` save. */
const receipts = (ctx: Ctx, id: string): SessionReceipt[] => sessionRecords(ctx).flatMap((records) => records.read(id).receipts ?? []);

/** The gate engine's tools; its rule is `gatesHook`. */
export const gateTools: PluginFactory<ToolGroup> = (ctx, io) => gatesTools(ctx, io, sessionRecords(ctx), (id) => author(ctx, id));

/** What session_begin and persona_select read, from the workspace, handoff and plan features. */
function beginSources(ctx: Ctx, io: Infra): session.BeginSources {
  const reader = workspace.createWorkspaceReader(io.fs, ctx.paths);
  return {
    personas: () => workspace.listPersonas(reader),
    workspaceTools: () => workspace.listWorkspaceTools(workspace.createToolRegistry(io.fs, ctx.paths)),
    mcpServers: () => workspace.listProjectMcpServers(reader),
    openHandoffs: () => handoff.listOpenHandoffs(handoff.createHandoffStore(io.fs, ctx.paths)),
    evicted: () => findEvicted(ctx.paths.root),
    memory: () => reader.memory(),
    preferences: () => reader.preferences(),
    identity: (id) => workspace.readPersonaIdentity(reader, id),
    personaSkills: (id) => workspace.personaSkills(reader, id),
    plan: () => plan.readPlan(plan.createPlanStore(io.fs, ctx.paths), ctx.clock.now(), !ctx.config.flags.noCalendar, ctx.config.userName),
    calendar: (days) => plan.readCalendarEvents(io.calendar, days)
  };
}

export const TOOL_GROUPS: PluginFactory<ToolGroup>[] = [
  (ctx, io) => ({
    id: "session",
    register: (s) =>
      session.registerSessionTools(mcp(s), { sources: beginSources(ctx, io), run, receipts: (id) => receipts(ctx, id) })
  }), // plugin:session
  (ctx, io) => ({ id: "experience", register: (s) => experience.registerExperienceTools(mcp(s), { store: experience.createExperienceStore(io.fs, ctx.paths), clock: ctx.clock }) }), // plugin:experience
  (ctx, io) => ({ id: "handoff", register: (s) => handoff.registerHandoffTools(mcp(s), { store: handoff.createHandoffStore(io.fs, ctx.paths, createSharedFiles(ctx.paths.root)), clock: ctx.clock, session: (id) => author(ctx, id) }) }), // plugin:handoff
  (ctx, io) => ({ id: "plan", register: (s) => plan.registerPlanTools(mcp(s), { store: plan.createPlanStore(io.fs, ctx.paths), calendar: io.calendar, clock: ctx.clock, hash: ctx.hash }) }), // plugin:plan
  (ctx, io) => ({ id: "agency", register: (s) => agency.registerAgencyTools(mcp(s), { store: agency.createAgencyStore(io.fs, ctx.paths), config: ctx.config }) }), // plugin:agency
  (ctx, io) => ({ id: "ideas", register: (s) => ideas.registerIdeasTools(mcp(s), { store: ideas.createIdeaStore(io.fs, ctx.paths), layout: ctx.config.layout }) }), // plugin:ideas
  (ctx, io) => ({
    id: "spawn",
    register: (s) =>
      spawn.registerSpawnTools(mcp(s), {
        names: { userName: ctx.config.userName, knowledge: ctx.config.layout.knowledge },
        spawner: spawn.createChildSpawner(ctx.paths.root, spawn.createPersonaCheck(io.fs, ctx.paths), spawn.createRouteSource(io.fs, ctx.paths)),
        usage: createUsageSnapshot(ctx.config.flags.usageFile ?? defaultUsagePath()),
        log: spawn.createSpawnLog(io.fs, ctx.paths, ctx.config.layout.spawnLog, ctx.log),
        stop: spawn.createSpawnStop(io.fs, ctx.paths, ctx.config.layout.spawnStop),
        providerLog: spawn.createProviderLog(io.fs, ctx.paths, ctx.log),
        taskId: gates.taskId,
        taskState: taskState(ctx, io),
        now: () => ctx.clock.now()
      })
  }), // plugin:spawn
  (ctx) => ({ id: "comfy", register: (s) => comfy.registerComfyTools(mcp(s), { comfy: comfy.createComfyPort({ root: ctx.paths.root, env: process.env }), paths: ctx.paths, userName: ctx.config.userName }) }), // plugin:comfy
  (ctx, io) => ({ id: "workspace", register: (s) => workspace.registerWorkspaceTools(mcp(s), { registry: workspace.createToolRegistry(io.fs, ctx.paths) }) }), // plugin:workspace
  gateTools // plugin:gates
];
