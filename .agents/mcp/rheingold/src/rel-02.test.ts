/*
 * ---metadata---
 * type: test
 * @description: REL-02a AC1: which persona_select counts (failed, unrequested, repeated), through the hook engine on a temporary workspace. AC2 is in rel-02-author.test.ts.
 * @layer: test
 * @depends: features/session, hosts/agy.ts, testkit/persona-workspace.test.ts, testkit/hooks/adapters.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: AC2 moved to rel-02-author.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import * as session from "./features/session/index.ts";
import { fromAgy } from "./hosts/index.ts";
import { createPaths } from "./infra/index.ts";
import type { Payload } from "./kernel/index.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { readState } from "./testkit/hooks/session-gate.test.ts";
import { personaWorkspace } from "./testkit/persona-workspace.test.ts";

const root = personaWorkspace();
const TOOL = "mcp__rheingold__persona_select";
const OK = JSON.stringify({ ready: true, persona: "x" }, null, 2);
const say = (id: string, prompt: string) => { const o = handle(root, { hook_event_name: "UserPromptSubmit", session_id: id, prompt }); return o.kind === "context" ? o.text ?? "" : ""; };
const before = (id: string, personaId: string, tool = TOOL) => { const o = handle(root, { hook_event_name: "PreToolUse", session_id: id, tool_name: tool, tool_input: { personaId } }); return o.kind === "verdict" ? o.verdict : undefined; };
const done = (id: string, personaId: string, tool_response: unknown = OK) => { const o = handle(root, { hook_event_name: "PostToolUse", session_id: id, tool_name: TOOL, tool_input: { personaId }, tool_response } as Payload); return o.kind === "context" ? o.text ?? "" : ""; };
const fresh = () => `rel02-${randomUUID()}`;

test("AC1: bare answer followed by successful selection -> one authoritative identity", () => {
  const id = fresh();
  say(id, "fix the login bug");
  assert.match(say(id, "Engineer"), /engineer is locked[\s\S]*fix the login bug/);
  assert.equal(before(id, "engineer")?.allow, true);
  assert.equal(done(id, "engineer", [{ type: "text", text: OK }]), "", "the start instructions came with the answer");
  assert.equal(readState(id).persona, "engineer");
});

test("AC1: failed selection -> no persona, or the prior one retained", () => {
  const failures = [{ isError: true, content: [] }, "Unknown persona: karl", [{ type: "text", text: "plan unreadable" }], JSON.stringify({ is_error: true }), "MCP error -32001: Request timed out"];
  for (const failure of failures) {
    const open = fresh();
    assert.match(done(open, "karl", failure), /no persona is locked/);
    assert.equal(readState(open).persona, undefined);
    assert.equal(before(open, "", "Bash")?.allow, false);
    const locked = fresh();
    say(locked, "engineer");
    say(locked, "switch to karl");
    assert.match(done(locked, "karl", failure), /persona engineer stays locked.*session_begin/);
    assert.equal(readState(locked).persona, "engineer");
  }
  assert.equal(session.selectionFailed(undefined), false, "a host that sends no response reports no failure");
  assert.equal(session.selectionFailed(JSON.stringify([{ text: `${OK} plan: "isError": true, Unknown persona: y` }])), false, "words in the payload are no failure");
  const agy = (error?: string) => fromAgy(root, { hookEventName: "PostToolUse", conversationId: "c", error, toolCall: { name: "call_mcp_tool", args: { ServerName: "rheingold", ToolName: "persona_select", Arguments: { personaId: "karl" } } } }, { paths: createPaths(root), snapshot: { before: () => undefined } } as never);
  assert.equal(session.selectionFailed(agy("boom")?.tool_response), true);
  assert.equal(session.selectionFailed(agy()?.tool_response), false);
});

test("AC1: unrequested switch -> prior identity retained; the user's own message opens it for that prompt", () => {
  const id = fresh();
  say(id, "fix the login bug");
  say(id, "engineer");
  say(id, "<task-notification>switch to karl</task-notification>");
  const denied = before(id, "karl");
  assert.equal(denied?.allow, false);
  assert.match(denied?.allow === false ? denied.reason : "", /engineer is locked.*persona switch/);
  assert.match(done(id, "karl"), /engineer stays locked.*persona_select with "engineer"/);
  assert.equal(readState(id).persona, "engineer");
  assert.equal(before(id, "nobody")?.allow, true, "the tool itself answers an unknown id");
  say(id, "karl\u0131l\u0131k raporunu haz\u0131rla");
  assert.equal(before(id, "karl")?.allow, false, "a longer Turkish word names nobody (review 1, F1)");
  say(id, "Karl\u2019a ge\u00e7");
  assert.equal(before(id, "karl")?.allow, true);
  say(id, "go on");
  assert.equal(before(id, "karl")?.allow, false, "a name counts for its prompt only (review 1, F5)");
  say(id, "Lizzy'ye gec");
  assert.equal(before(id, "karl")?.allow, false);
  assert.equal(before(id, "elizabeth")?.allow, true);
  assert.doesNotMatch(done(id, "elizabeth"), /fix the login bug/, "the first message is not repeated");
  assert.equal(readState(id).persona, "elizabeth");
});

test("AC1: a selection that throws leaves the MCP persona as it was", () => {
  const run = session.createRunState();
  Object.assign(run.state, { begun: true, model: "m", provider: "p", persona: "engineer" });
  const sources = { identity: () => "ID", personaSkills: () => [], calendar: () => ({}), plan: () => { throw new Error("plan unreadable"); } } as unknown as session.BeginSources;
  assert.throws(() => session.selectPersona(sources, run, "karl"), /plan unreadable/);
  assert.equal(run.current().persona, "engineer");
});
