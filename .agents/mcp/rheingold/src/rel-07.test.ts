/*
 * ---metadata---
 * type: test
 * @description: REL-07 AC1 (step file docs/active/rheingold/agent-reliability/agent-reliability-07.md): session_end judges by what its own session saved, through the hooks of each host and the real tools: midnight, other sessions and projects, refused calls, a host without answers.
 * @layer: test
 * @depends: plugins.ts, hosts/agy.ts, features/session/index.ts, testkit/persona-workspace.test.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import * as session from "./features/session/index.ts";
import { fromAgy } from "./hosts/index.ts";
import { createConfig } from "./infra/config.ts";
import { createClock, createFs, createHasher, createLog, createPaths, createTempStore } from "./infra/index.ts";
import { NO_SESSION, scopeTemp, type AgentHost, type Ctx, type Infra, type Payload, type SessionView } from "./kernel/index.ts";
import { hookEngine, hookInfra, TOOL_GROUPS } from "./plugins.ts";
import { personaWorkspace } from "./testkit/persona-workspace.test.ts";

type Reply = { content: Array<{ type: string; text: string }>; isError?: boolean };
type Closed = { ok: boolean; reason: string; receipts?: unknown[] };
const io = { fs: createFs(), calendar: { read: () => ({ ok: true }), sync: () => ({ ok: true }) }, load: async () => ({}) } as unknown as Infra;
const DAY = 86_400_000;

/** How each host hands the answer of an MCP tool to the hook; agy sends none, only an error. */
const ANSWER: Record<AgentHost, (out: Reply) => object> = {
  claude: (out) => ({ tool_response: out.content }),
  codex: (out) => ({ tool_response: { content: out.content, isError: out.isError ?? false, error: null } }),
  cursor: (out) => ({ tool_output: JSON.stringify(out) }),
  agy: () => ({})
};

function workspace() {
  const root = personaWorkspace();
  let late = 0;
  const ctx: Ctx = { config: createConfig(root, { RHEINGOLD_NO_CALENDAR: "1" }), paths: createPaths(root), clock: { ...createClock(), now: () => new Date(Date.now() + late) }, hash: createHasher(), log: createLog() };
  const tools = new Map<string, (input: unknown) => Promise<Reply>>();
  const ready = (async () => {
    for (const factory of TOOL_GROUPS.slice(0, 3)) await factory(ctx, io).register({ tool: (name: string, _t: string, _s: unknown, run: never) => void tools.set(name, run) } as never);
  })();
  const store = (host: AgentHost) => session.createSessionStore(scopeTemp(createTempStore(), ctx.hash, host));
  const engine = (host: AgentHost, payload: object) => hookEngine(ctx, hookInfra(ctx, io), ["session-gate", "session-flow"], host)(payload as Payload);
  /** One tool call as the host makes it: hook before, tool, hook after. */
  const call = async (host: AgentHost, id: string, name: string, tool_input: Record<string, unknown>, after = "PostToolUse"): Promise<Reply> => {
    await ready;
    const base = host === "cursor" ? { conversation_id: id, tool_name: `MCP:${name}`, tool_input } : { session_id: id, tool_name: `mcp__rheingold__${name}`, tool_input };
    const gate = engine(host, { ...base, hook_event_name: "PreToolUse" });
    if (gate.kind === "verdict" && !gate.verdict.allow) return { isError: true, content: [{ type: "text", text: gate.verdict.reason }] };
    // The SDK answers a tool that throws with isError.
    const out = await tools.get(name)!(tool_input).catch((error: Error): Reply => ({ isError: true, content: [{ type: "text", text: error.message }] }));
    const agy = { hookEventName: after, conversationId: id, workspacePaths: [root], toolCall: { name: "call_mcp_tool", args: { ServerName: "rheingold_rheingold", ToolName: name, Arguments: tool_input } } };
    engine(host, host === "agy" ? fromAgy(root, agy, { paths: ctx.paths } as never)! : { ...base, hook_event_name: after, ...ANSWER[host](out) });
    return out;
  };
  return {
    call, store, engine,
    tool: async (name: string, input: object) => (await ready, tools.get(name)!(input)),
    midnight: () => void (late = DAY),
    open: (host: AgentHost, more: SessionView = {}) => {
      const id = `rel07-${randomUUID()}`;
      for (const [key, value] of Object.entries({ persona: "engineer", begun: { provider: "p", model: "m" }, ...more })) store(host).patch(id, "session", key as "persona", value as string);
      return id;
    },
    lesson: (host: AgentHost, id: string, project = "rheingold") => call(host, id, "experience_add", { project, kind: "do", lesson: "x" }),
    handoff: (host: AgentHost, id: string, more: object = {}, after?: string) => call(host, id, "handoff_write", { project: "rheingold", item: "REL-07", session: id, task: "t", done: [], remaining: ["r"], next: "n", ...more }, after),
    close: async (host: AgentHost, id: string, remaining = false, named: string | undefined = id): Promise<Closed> => {
      const out = await call(host, id, "session_end", { remaining, ...(named ? { session: named } : {}) });
      return out.content[0].text.startsWith("{") ? (JSON.parse(out.content[0].text) as Closed) : { ok: false, reason: out.content[0].text };
    }
  };
}

for (const host of ["claude", "codex", "cursor", "agy"] as const) {
  test(`AC1: same session saves before midnight and closes afterward -> recognized (${host})`, async () => {
    const w = workspace();
    const id = w.open(host);
    await w.lesson(host, id, "workspace");
    assert.equal((await w.close(host, id)).ok, true, "a lesson is enough when nothing remains");
    w.store(host).patch(id, "session", "ended", undefined);
    assert.match((await w.close(host, id, true)).reason, /no handoff note of this session/);
    assert.equal(w.store(host).read(id).ended, undefined, "a refused close ends nothing");
    await w.handoff(host, id);
    await w.handoff(host, id);
    assert.equal((await w.handoff(host, w.open(host), { revision: 2 })).isError, undefined, "another session replaces the note");
    w.midnight();
    const closed = await w.close(host, id, true);
    assert.equal(closed.ok, true, closed.reason);
    const seen = closed.receipts as Array<{ kind: string; project: string; item?: string; file?: string }>;
    assert.deepEqual(seen.map(({ kind, project, item }) => [kind, project, item]), [["lesson", "workspace", undefined], ["handoff", "rheingold", "REL-07"]], "each once, with project and item; they need not match");
    assert.equal(seen[1].file, ".agents/handoff/rheingold--rel-07.md", "also when another session replaced the note since");
    assert.equal(w.store(host).read(id).ended, true);
  });
}

test("AC1 negative: other project modified today -> cannot certify this session", async () => {
  const w = workspace();
  const [own, other] = [w.open("claude"), w.open("codex")];
  await w.lesson("codex", other, "example-app");
  await w.handoff("codex", other, { project: "example-app" });
  assert.match((await w.close("claude", own)).reason, /No lesson of this session is on record/);
  assert.match((await w.close("claude", own, false, other)).reason, new RegExp(`session "${own}"`), "the session of somebody else");
  assert.match((await w.close("claude", own, false, "")).reason, new RegExp(`session "${own}"`), "no session named");
  assert.equal(w.store("claude").read(own).ended, undefined);
  await w.lesson("claude", own);
  assert.match((await w.close("claude", own, true)).reason, /no handoff note of this session/);
  assert.equal((await w.close("claude", own)).ok, true);
});

test("AC1 negative: a refused or failed call is no receipt", async () => {
  const w = workspace();
  for (const after of ["PostToolUse", "PostToolUseFailure"]) {
    const [first, id] = [w.open("claude"), w.open("claude")];
    await w.handoff("claude", first, { item: after });
    assert.equal((await w.handoff("claude", id, { item: after }, after)).isError, true, "the note of another session");
    assert.equal(w.store("claude").read(id).receipts, undefined);
  }
  const id = w.open("claude");
  const after = (tool_name: string, tool_response: unknown) => w.engine("claude", { hook_event_name: "PostToolUse", session_id: id, tool_name, tool_input: { project: "p" }, tool_response });
  for (const answer of [undefined, "", "timed out", { isError: true, content: [] }, '{"file":".agents/handoff/p.md"}', { file: ".agents/experience/a.md", isError: true }]) after("mcp__rheingold__experience_add", answer);
  for (const tool of ["mcp__notes__experience_add", "mcp__rheingold__experience_add_all"]) after(tool, '{"file":".agents/experience/a.md"}');
  after("mcp__rheingold__experience_add", { ok: true });
  assert.equal(w.store("claude").read(id).receipts, undefined);
});

test("AC1 negative: agy tells no answer, so a refused note or lesson is no receipt and a refused close ends nothing", async () => {
  const w = workspace();
  const [first, id] = [w.open("agy"), w.open("agy")];
  assert.equal((await w.lesson("agy", id, ".")).isError, true);
  await w.lesson("agy", first, "p");
  for (const tool_input of [{ project: "p", lesson: "not written" }, { project: "q", lesson: "x" }]) {
    w.engine("agy", { hook_event_name: "PostToolUse", session_id: id, tool_name: "mcp__rheingold__experience_add", tool_input, tool_response: { ok: true } });
  }
  assert.match((await w.close("agy", id)).reason, /No lesson of this session/);
  await w.lesson("agy", id);
  await w.handoff("agy", first);
  assert.equal((await w.handoff("agy", id)).isError, true, "the note of another session stays");
  assert.match((await w.close("agy", id, true)).reason, /no handoff note of this session/);
  assert.equal(w.store("agy").read(id).ended, undefined);
});

test("AC1: many lessons push no note out, a record of another form is dropped alone, no id is no close", async () => {
  const w = workspace();
  const id = w.open("claude");
  await w.handoff("claude", id);
  for (let n = 0; n < 60; n++) w.engine("claude", { hook_event_name: "PostToolUse", session_id: id, tool_name: "mcp__rheingold__experience_add", tool_input: { project: "p" }, tool_response: `{"file":".agents/experience/${n}.md"}` });
  const kept = w.store("claude").read(id).receipts ?? [];
  assert.deepEqual([kept.length, kept[0].kind, kept.at(-1)?.file], [51, "handoff", ".agents/experience/59.md"]);
  w.store("claude").patch(id, "session", "receipts", [{ kind: "x" }] as never);
  assert.deepEqual([w.store("claude").read(id).receipts, w.store("claude").read(id).persona], [undefined, "engineer"]);
  assert.equal((await w.tool("session_end", { remaining: false })).isError, true, "the tool itself asks for the session too");
  assert.equal(session.checkCloser(NO_SESSION, { remaining: false, session: NO_SESSION }).allow, false);
});
