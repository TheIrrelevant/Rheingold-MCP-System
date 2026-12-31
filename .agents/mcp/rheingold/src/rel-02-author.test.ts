/*
 * ---metadata---
 * type: test
 * @description: REL-02a AC2: the author of a handoff after a restart, after /clear, on a shared server process and without a certain identity, through the real hook rule and tool groups on a temporary workspace.
 * @layer: test
 * @depends: plugins.ts, features/session, testkit/persona-workspace.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, split of rel-02.test.ts (REL-02a review 2)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as session from "./features/session/index.ts";
import { createConfig } from "./infra/config.ts";
import { createClock, createFs, createHasher, createLog, createPaths, createTempStore } from "./infra/index.ts";
import { NO_SESSION, scopeTemp, type AgentHost, type Ctx, type Infra, type Payload } from "./kernel/index.ts";
import { hookEngine, hookInfra } from "./plugins.ts";
import { personaWorkspace } from "./testkit/persona-workspace.test.ts";

const root = personaWorkspace();
const fresh = () => `rel02-${randomUUID()}`;
type Reply = { content: Array<{ text: string }>; isError?: boolean };
type Tools = (name: string, input: unknown) => Promise<Reply>;
const ctx = (): Ctx => ({ config: createConfig(root, { RHEINGOLD_NO_CALENDAR: "1" }), paths: createPaths(root), clock: createClock(), hash: createHasher(), log: createLog() });
const io = { fs: createFs(), calendar: { read: () => ({ ok: true }), sync: () => ({ ok: true }) }, load: async () => ({}) } as unknown as Infra;

/** The session and handoff tools of a new server process (fresh module state). */
async function server(): Promise<Tools> {
  const { TOOL_GROUPS } = (await import(`./plugins.ts?${randomUUID()}`)) as typeof import("./plugins.ts");
  const tools = new Map<string, (input: unknown) => Promise<Reply>>();
  const fake = { tool: (name: string, _text: string, _schema: unknown, run: (input: unknown) => Promise<Reply>) => tools.set(name, run) };
  for (const factory of TOOL_GROUPS.slice(0, 3)) await factory(ctx(), io).register(fake as never);
  return (name, input) => tools.get(name)!(input);
}

/** One tool call of a conversation as a host makes it: hook before, tool, hook after. */
async function call(host: AgentHost, id: string, tools: Tools, name: string, input: Record<string, unknown>): Promise<Reply> {
  const hook = (event: string, more: object = {}) => hookEngine(ctx(), hookInfra(ctx(), io), ["session-gate"], host)({ hook_event_name: event, session_id: id, tool_name: `mcp__rheingold__${name}`, tool_input: input, ...more } as Payload);
  const gate = hook("PreToolUse");
  if (gate.kind === "verdict" && !gate.verdict.allow) return { isError: true, content: [{ text: gate.verdict.reason }] };
  const out = await tools(name, input);
  hook("PostToolUse", { tool_response: out });
  return out;
}
async function start(host: AgentHost, id: string, tools: Tools, persona: string, model: string) {
  await call(host, id, tools, "session_begin", { provider: "p", model });
  assert.equal((await call(host, id, tools, "persona_select", { personaId: persona })).isError, undefined);
}
const write = (host: AgentHost, id: string, tools: Tools, project: string, session = id) => call(host, id, tools, "handoff_write", { project, session, task: "t", done: [], remaining: ["r"], next: "n" });
const file = (project: string) => join(root, ".agents/handoff", `${project}.md`);
const author = (project: string) => /^model: (.+)\npersona: (.+)$/m.exec(readFileSync(file(project), "utf8"))?.slice(1);
const refused = (out: Reply, project: string, why: RegExp) => {
  assert.equal(out.isError, true);
  assert.match(out.content[0].text, why);
  assert.equal(existsSync(file(project)), false);
};
const store = (host: AgentHost) => session.createSessionStore(scopeTemp(createTempStore(), createHasher(), host));

test("AC2: restart then handoff -> correct model and persona", async () => {
  const id = fresh();
  await start("claude", id, await server(), "engineer", "model-7");
  assert.equal((await write("claude", id, await server(), "restarted")).isError, undefined);
  assert.deepEqual(author("restarted"), ["model-7", "engineer"]);
});

test("AC2: inconsistent identities -> one recovery instruction, no unattributed write", async () => {
  const id = fresh();
  const tools = await server();
  await start("claude", id, tools, "engineer", "model-7");
  store("claude").patch(id, "session", "persona", "karl");
  const out = await write("claude", id, tools, "two-names");
  refused(out, "two-names", /server holds persona engineer, the hooks hold karl/);
  assert.equal(out.content[0].text.match(/Call session_begin/g)?.length, 1);
  const again = await server();
  const direct = (project: string, session: string) => again("handoff_write", { project, session, task: "t", done: [], remaining: [], next: "n" });
  refused(await direct("nobody", fresh()), "nobody", /hold no persona/);
  refused(await write("claude", fresh(), again, "no-persona"), "no-persona", /no persona on record/);
  const twice = fresh();
  await start("claude", twice, again, "engineer", "model-a");
  await start("codex", twice, again, "engineer", "model-b");
  refused(await write("codex", twice, again, "two-models"), "two-models", /different authors.*model-a.*model-b/);
});

test("AC2: a session without its own model or without an id takes no other session's author (review 2, F3 F6)", async () => {
  const [a, b, tools] = [fresh(), fresh(), await server()];
  store("agy").patch(a, "session", "persona", "engineer");
  await start("agy", b, tools, "engineer", "model-b");
  refused(await write("agy", a, tools, "no-model"), "no-model", /no model on record/);
  refused(await tools("handoff_write", { project: "no-model", session: a, task: "t", done: [], remaining: [], next: "n" }), "no-model", /no persona with a model/);
  for (const id of ["", NO_SESSION]) refused(await write("agy", id, tools, "no-id", b), "no-id", /no session id/);
});

test("AC2: a blank model is no model (review 3, F9)", async () => {
  const [id, tools] = [fresh(), await server()];
  await start("claude", id, tools, "engineer", "model-7");
  for (const model of ["", "  "]) {
    await start("claude", id, tools, "engineer", model);
    refused(await write("claude", id, tools, "blank"), "blank", /no model on record/);
    store("claude").patch(id, "session", "begun", { provider: "p", model });
    refused(await tools("handoff_write", { project: "blank", session: id, task: "t", done: [], remaining: [], next: "n" }), "blank", /no persona with a model/);
  }
});

test("AC2: a record from before the host keys does not block the handoff after a switch (review 2, F8)", async () => {
  const [id, tools] = [fresh(), await server()];
  createTempStore().write("session", id, JSON.stringify({ persona: "engineer" }));
  await call("claude", id, tools, "session_begin", { provider: "p", model: "model-k" });
  store("claude").patch(id, "session", "personaAsked", ["karl"]);
  assert.equal((await call("claude", id, tools, "persona_select", { personaId: "karl" })).isError, undefined);
  assert.equal((await write("claude", id, tools, "switched")).isError, undefined);
  assert.deepEqual(author("switched"), ["model-k", "karl"]);
});

test("AC2: two conversations on one server process keep their own author", async () => {
  const [a, b, tools] = [fresh(), fresh(), await server()];
  await start("agy", a, tools, "engineer", "model-a");
  await start("agy", b, tools, "karl", "model-b");
  refused(await write("agy", a, tools, "shared-a"), "shared-a", /server holds persona karl, the hooks hold engineer/);
  await start("agy", a, tools, "engineer", "model-a");
  await write("agy", a, tools, "shared-a");
  assert.deepEqual(author("shared-a"), ["model-a", "engineer"]);
  const c = fresh();
  await start("agy", c, tools, "engineer", "model-c");
  await write("agy", a, tools, "same-persona");
  assert.deepEqual(author("same-persona"), ["model-a", "engineer"]);
  refused(await write("agy", a, tools, "wrong-id", c), "wrong-id", new RegExp(`own id.*session "${a}"`));
});

test("AC2: after /clear the old and the new session keep their own author, also after a restart", async () => {
  const [old, next, tools] = [fresh(), fresh(), await server()];
  await start("claude", old, tools, "engineer", "model-old");
  await start("claude", next, tools, "engineer", "model-new");
  await write("claude", next, tools, "cleared");
  assert.deepEqual(author("cleared"), ["model-new", "engineer"]);
  await write("claude", old, await server(), "old-again");
  assert.deepEqual(author("old-again"), ["model-old", "engineer"]);
});
