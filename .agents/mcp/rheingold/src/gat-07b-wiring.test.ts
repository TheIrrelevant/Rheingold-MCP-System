/*
 * ---metadata---
 * type: test
 * @description: GAT-07b with the real wiring: gatesHook of plugins/gates.ts in the full rule list of a launched child on every host, startedFor on real logs, and what the spawn tools are told of a task.
 * @depends: @rheingold/spawn, plugins.ts, plugins/gates.ts, features/spawn/index.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: the rule is in the live list, existing test opened by the user 2026-12-23 for the cutover (GAT-08c)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { childPrompt } from "@rheingold/spawn";
import * as gates from "./features/gates/index.ts";
import * as session from "./features/session/index.ts";
import * as spawn from "./features/spawn/index.ts";
import { fromAgy } from "./hosts/index.ts";
import { createConfig } from "./infra/config.ts";
import { createClock, createFs, createHasher, createLog, createPaths, createSharedFiles, createTempStore } from "./infra/index.ts";
import { scopeTemp, type AgentHost, type Ctx, type Infra, type Payload } from "./kernel/index.ts";
import { hookEngine, hookInfra } from "./plugins.ts";
import { taskState } from "./plugins/gates.ts";
import { HOSTS } from "./testkit/gate-hosts.test.ts";
import { agent, INPUT, record, roles, workspace } from "./testkit/gate-tasks.test.ts";

const MODEL = "codex/gpt-6.3-astra";
const io = { fs: createFs(), calendar: { read: () => ({ ok: true }), sync: () => ({ ok: true }) }, load: async () => ({}) } as unknown as Infra;

function setup() {
  const w = workspace();
  writeFileSync(join(w.root, "rheingold.config.json"), JSON.stringify({ gates: { roles }, node: process.execPath }));
  mkdirSync(join(w.root, ".agents/personas/critic"), { recursive: true });
  writeFileSync(join(w.root, ".agents/personas/critic/identity.md"), "---\nname: critic\n---\n");
  const ctx = (env: NodeJS.ProcessEnv = {}): Ctx => ({ config: createConfig(w.root, { RHEINGOLD_NO_CALENDAR: "1", ...env }), paths: createPaths(w.root), clock: createClock(), hash: createHasher(), log: createLog() });
  // The locks of the real adapters, not those of the kit.
  const deps = { ...w.boot(), store: gates.createGateStore(createSharedFiles(w.root), createPaths(w.root), createHasher()) };
  record(gates.openTask(deps, INPUT, agent("planner")));
  const hook = (host: AgentHost, env: NodeJS.ProcessEnv, payload: Payload) => {
    const own = ctx(env);
    const out = hookEngine(own, hookInfra(own, io), ["session-gate", "session-flow", "gates"], host)(payload);
    return out.kind === "verdict" ? (out.verdict.allow ? "allowed" : out.verdict.reason) : out.kind === "context" ? (out.text ?? "") : "allowed";
  };
  return { w, ctx, hook };
}

test("AC1, AC4: the real hook binds a launched child on every host, and nobody else", () => {
  const { w, hook } = setup();
  const prompt = childPrompt({ persona: "critic", task: "Review", startup: "marker", provider: "codex", model: MODEL, taskId: "EDT-06" });
  const file = join(w.root, "repos/app/a.ts");
  for (const host of HOSTS) {
    const say = (session_id: string): Payload => host === "agy"
      ? fromAgy(w.root, { hookEventName: "PreInvocation", conversationId: session_id, lastUserInput: prompt }, { paths: createPaths(w.root), snapshot: { before: () => undefined } })!
      : { hook_event_name: "UserPromptSubmit", session_id, prompt };
    const write = (session_id: string): Payload => ({ hook_event_name: "PreToolUse", session_id, tool_name: "Write", tool_input: { file_path: file, content: "x" } });
    const read = (id: string) => session.createSessionStore(scopeTemp(createTempStore(), createHasher(), host)).read(id);
    const [child, user] = [`07b-${randomUUID()}`, `07b-${randomUUID()}`];
    assert.match(hook(host, { RHEINGOLD_CHILD: "1" }, say(child)) ?? "", /works on EDT-06/, host);
    assert.deepEqual([read(child).gateTask, read(child).begun], ["EDT-06", { provider: "codex", model: MODEL }], host);
    assert.match(hook(host, { RHEINGOLD_CHILD: "1" }, write(child)) ?? "", /belongs to EDT-06\. critic is no developer/, host);
    hook(host, {}, say(user));
    assert.deepEqual([read(user).gateTask, read(user).begun, read(user).persona], [undefined, undefined, undefined], `${host}: a pasted marker`);
  }
});

test("AC2: the real hook knows from the logs what a child was started for", () => {
  const { w, ctx, hook } = setup();
  const log = spawn.createProviderLog(createFs(), createPaths(w.root), { error: (text) => assert.fail(text) });
  const now = new Date();
  for (const [id, taskId] of [["own", "EDT-06"], ["other", "EDT-07"]]) {
    log.append("codex", spawn.monthKey(now), spawn.toLine({ time: now.toISOString(), host: "mcp", persona: "critic", runId: `${id}@1`, first: true, provider: "codex", model: MODEL, taskId, task: "t", status: "finished" }));
  }
  const parent = `07b-${randomUUID()}`;
  const own = ctx();
  const store = session.createSessionStore(scopeTemp(createTempStore(), createHasher(), "claude"), own.log);
  store.patch(parent, "session", "persona", "engineer");
  store.patch(parent, "gates", "gateTask", "EDT-06");
  const resume = (agentId: string) => hook("claude", {}, { hook_event_name: "PreToolUse", session_id: parent, tool_name: "mcp__rheingold__spawn_resume", tool_input: { agentId, message: "m" } });
  assert.equal(resume("own"), "allowed");
  assert.match(resume("other") ?? "", /started for EDT-07/);
});

test("AC1: the spawn tools are told whether the engine has the task", () => {
  const { w, ctx } = setup();
  const state = taskState(ctx(), io);
  writeFileSync(w.file("EDT-98"), "{");
  assert.deepEqual([state("EDT-06"), state("EDT-99")], ["open", "unknown"]);
  assert.match((state("EDT-98") as { problem: string }).problem, /EDT-98 cannot be used/);
});
