/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): the gate engine as it will be registered, on a workspace with its own config: the real rule in HOOK_RULES, the real tools in TOOL_GROUPS, session records in the temp folder, real git and real checks. One host session per persona.
 * @depends: plugins.ts, features/session/index.ts, infra/config.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: the engine is in the live lists, existing test opened by the user 2026-12-23 for the cutover (GAT-08c)
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TaskRecord } from "../features/gates/index.ts";
import * as session from "../features/session/index.ts";
import { createConfig } from "../infra/config.ts";
import { createClock, createFs, createHasher, createLog, createPaths, createTempStore } from "../infra/index.ts";
import { scopeTemp, type Ctx, type Infra, type Payload, type RepoCheck } from "../kernel/index.ts";
import { gateTools, hookEngine, hookInfra, TOOL_GROUPS } from "../plugins.ts";
import { commit, INPUT, roles, workspace } from "./gate-tasks.test.ts";

type Reply = { ok: boolean; code?: string; reason?: string; [key: string]: unknown };

export async function live(checks: Record<string, RepoCheck>) {
  process.env.HOME = mkdtempSync(join(tmpdir(), "gat06-home-"));
  const w = workspace();
  for (const repo of INPUT.repos) commit(join(w.root, repo));
  const configure = (now: Record<string, RepoCheck>, more: object = {}) => writeFileSync(join(w.root, "rheingold.config.json"), JSON.stringify({ gates: { roles, checks: now, ...more }, node: process.execPath }));
  configure(checks);
  const ctx = (): Ctx => ({ config: createConfig(w.root, { RHEINGOLD_NO_CALENDAR: "1" }), paths: createPaths(w.root), clock: createClock(), hash: createHasher(), log: createLog() });
  const io = { fs: createFs(), calendar: { read: () => ({ ok: true }), sync: () => ({ ok: true }) }, load: async () => ({}) } as unknown as Infra;
  const records = session.createSessionStore(scopeTemp(createTempStore(), createHasher(), "claude"));
  const ids = Object.fromEntries(["planner", "engineer", "critic"].map((persona) => {
    const id = `gat06-${randomUUID()}`;
    records.patch(id, "session", "persona", persona);
    records.patch(id, "session", "begun", { provider: "p", model: "m" });
    return [persona, id];
  }));
  const hook = (persona: string, payload: Payload) => hookEngine(ctx(), hookInfra(ctx(), io), ["session-gate", "gates"], "claude")({ session_id: ids[persona], ...payload });
  const record = () => JSON.parse(w.read()) as TaskRecord;
  /** The tools as a server started now has them. */
  const connect = async () => {
    const tools = new Map<string, (input: unknown) => Promise<{ content: Array<{ text: string }> }>>();
    for (const factory of TOOL_GROUPS.filter((group) => group === gateTools)) await factory(ctx(), io).register({ tool: (name: string, _t: string, _s: unknown, run: never) => void tools.set(name, run) } as never);
    return async (persona: string, name: string, input: Record<string, unknown>): Promise<Reply> => {
      const named = { task: "EDT-06", ...input, session: ids[persona] };
      const out = hook(persona, { hook_event_name: "PreToolUse", tool_name: `mcp__rheingold__${name}`, tool_input: named });
      if (out.kind === "verdict" && !out.verdict.allow) return { ok: false, code: "denied", reason: out.verdict.reason };
      return JSON.parse((await tools.get(name)!(named)).content[0].text) as Reply;
    };
  };
  return {
    w, configure, connect, record,
    prompt: (persona: string, prompt: string) => JSON.stringify(hook(persona, { hook_event_name: "UserPromptSubmit", prompt })),
    work: (repo = "repos/app") => commit(join(w.root, repo)),
    /** Nothing to take back: the engine is in the live lists. */
    close: () => undefined
  };
}
