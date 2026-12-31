/*
 * ---metadata---
 * type: app-source
 * @description: The two plugins of the gate engine (ADR 0022), live since the cutover (GAT-08c): gatesHook stands in HOOK_RULES after session-gate, gatesTools in TOOL_GROUPS (as `gateTools` of plugins.ts). Each can be removed without the other: without the hook no gate call is proven, so the tools write nothing; without the tools the rules of a bound session still hold.
 * @layer: entry
 * @depends: kernel/plugin.ts, infra/index.ts, infra/config.ts, features/arch/index.ts, features/gates/index.ts, features/session/index.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the architecture gate gets its reader and the exempt repos (GRL-01)
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Ctx, Git, HookInfra, HookRule, Infra, PluginFactory, SessionPort, ToolGroup } from "../kernel/index.ts";
import * as arch from "../features/arch/index.ts";
import * as gates from "../features/gates/index.ts";
import * as session from "../features/session/index.ts";
import * as spawn from "../features/spawn/index.ts";
import { createConfig } from "../infra/config.ts";
import { createGit, createOpenPage, createRunCommand, createSharedFiles, processAlive } from "../infra/index.ts";

/** The checks as the config names them now: a server outlives changes of the file. One that cannot be read names none, so nothing passes. */
const checksNow = (ctx: Ctx) => createConfig(ctx.paths.root).gates?.checks ?? {};

const deps = (ctx: Ctx, { fs }: Infra, git: Git): gates.GateDeps => ({
  store: gates.createGateStore(createSharedFiles(ctx.paths.root), ctx.paths, ctx.hash),
  places: gates.createPlaces(fs, git, ctx.paths, (repo) => Object.entries(checksNow(ctx)).find(([name]) => name === repo)?.[1].notes ?? []),
  clock: ctx.clock,
  roles: ctx.config.gates?.roles ?? {},
  design: { approved: arch.isApproved, exempt: ctx.config.gates?.architecture?.exempt ?? [] },
  page: createOpenPage()
});

export const gatesHook: PluginFactory<HookRule, HookInfra> = (ctx, io) => {
  const { child } = ctx.config.flags;
  const [marker, log] = [session.createChildMarker(child), spawn.createProviderLog(io.fs, ctx.paths, ctx.log)];
  return gates.gatesRule(kept(ctx, deps(ctx, io, io.git)), child, {
    session: session.createSessionStore(io.temp, ctx.log),
    hash: ctx.hash,
    paths: ctx.paths,
    childTask: (prompt) => marker.run?.(prompt)?.task,
    startedFor: (agentId) => spawn.resumedTask(log, agentId, ctx.clock.now())
  });
};

/** For the spawn tools: whether the engine has this task, before a child is started for it. */
export const taskState = (ctx: Ctx, io: Infra): NonNullable<spawn.SpawnDeps["taskState"]> => {
  const own = deps(ctx, io, createGit());
  return (id) => {
    const status = gates.taskStatus(own, id);
    if (status.ok) return "open";
    return status.code === "unknown-task" ? "unknown" : { problem: `${status.reason} ${status.recover}` };
  };
};

/** The hook that hears "accept" has a few seconds: it takes the result there is. */
const kept = (ctx: Ctx, base: gates.GateDeps): gates.GateDeps => ({ ...base, check: gates.createKeptCheck({ ...ctx, files: createSharedFiles(ctx.paths.root), store: base.store }) });

/** Only the tools run checks; what they report comes from the kept ones. */
const checking = (ctx: Ctx, base: gates.GateDeps): gates.GateDeps => ({
  ...base,
  last: kept(ctx, base).check,
  check: gates.createCheck({
    ...ctx,
    get checks() {
      return checksNow(ctx);
    },
    files: createSharedFiles(ctx.paths.root),
    places: base.places,
    run: createRunCommand(ctx.paths.dirname(ctx.config.node)),
    server: { pid: process.pid, alive: processAlive }
  })
});

/** The spawn feature keeps the logs, the status of a task sums them. */
const spending = (ctx: Ctx, io: Infra): Pick<gates.GateDeps, "spent" | "softTokens"> => {
  const log = spawn.createProviderLog(io.fs, ctx.paths, ctx.log);
  return { spent: (task) => spawn.taskSpend(log, task, ctx.clock.now()), softTokens: ctx.config.gates?.softTokens };
};

/** `records` = the session records of every host, `author` = who a session is by them. */
export const gatesTools = (ctx: Ctx, io: Infra, records: readonly SessionPort[], author: (id: string) => session.Stamp): ToolGroup => ({
  id: "gates",
  register: (s) => gates.registerGateTools(s as unknown as McpServer, { gates: { ...checking(ctx, deps(ctx, io, createGit())), ...spending(ctx, io) }, session: gates.provenCaller(records, ctx.hash, author) })
});
