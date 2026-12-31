/*
 * ---metadata---
 * type: test
 * @description: REL-02b AC3 in the spawner: a child whose record is lost resumes with the persona, mode and task of its logged origin; a child on record gets its marker again and its record wins; an origin without a mode stays read-only; an origin counts only on its own provider.
 * @depends: spawner.ts, prompt.ts, provider.ts, policy.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-02b)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelRules } from "./policy.ts";
import { parsePersonaMarker, resumePrompt } from "./prompt.ts";
import type { Provider } from "./provider.ts";
import { createSpawner, type ChildOrigin } from "./spawner.ts";

const rules: ModelRules = { defaultModel: "one", isIncluded: () => true, paidHint: "bills credit" };

function fake() {
  const calls: Array<{ provider: string; prompt: string; mode?: string }> = [];
  const provider = (id: string, prefix?: string): Provider => ({
    id,
    prefix,
    rules: { ...rules, defaultModel: `${prefix ?? ""}one` },
    models: async () => [{ id: `${prefix ?? ""}one`, displayName: id, aliases: [] }],
    status: async () => ({ loggedIn: true }),
    spawn: async () => ({ agentId: "agent-1", runId: "agent-1@1", status: "finished" }),
    resume: async (agentId, prompt, _cwd, _model, mode) => {
      calls.push({ provider: id, prompt, mode });
      return { agentId, runId: `${agentId}@2`, status: "finished" };
    }
  });
  return { spawner: createSpawner([provider("fake"), provider("other", "other/")], "/ws", () => true), calls };
}

const ORIGIN: ChildOrigin = { persona: "engineer", provider: "fake", mode: "agent", task: "Build the parser" };

test("AC3: lost temporary state with durable child record -> persona, mode and task come from the origin", async () => {
  const { spawner, calls } = fake();
  const out = await spawner.resume("agent-1", "Now add a test.", { origin: ORIGIN });
  assert.equal(calls[0].mode, "agent");
  assert.equal(out.mode, "agent");
  assert.ok(calls[0].prompt.startsWith("[rheingold persona=engineer]\n"));
  assert.match(calls[0].prompt, /Your first task began: Build the parser\n[\s\S]*Follow-up from the parent agent[\s\S]*Now add a test\.$/);
  await spawner.resume("agent-1", "And again.");
  assert.equal(calls[1].mode, "agent", "the next follow-up needs no origin");
  assert.equal(parsePersonaMarker(calls[1].prompt), "engineer");
});

test("AC3: a child on record carries its marker again and its record wins over the origin", async () => {
  const { spawner, calls } = fake();
  const spawned = await spawner.spawn({ persona: "critic", task: "Review it", mode: "plan" });
  assert.equal(spawned.mode, "plan");
  assert.equal(spawner.personaFor("agent-1"), "critic");
  const out = await spawner.resume("agent-1", "Round 2", { origin: ORIGIN });
  assert.deepEqual([calls[0].mode, out.mode, out.persona], ["plan", "plan", "critic"]);
  assert.equal(parsePersonaMarker(calls[0].prompt), "critic");
  assert.match(calls[0].prompt, /Your first task began: Review it\n/);
  assert.doesNotMatch(calls[0].prompt, /Build the parser/, "one source, never a mix (review 1 F2)");
});

test("AC3 negative: an origin without a mode, or no origin, never gets write access", async () => {
  const { spawner, calls } = fake();
  await spawner.resume("agent-1", "go on", { origin: { ...ORIGIN, mode: undefined } });
  await spawner.resume("agent-2", "go on");
  assert.deepEqual(calls.map((c) => c.mode), ["plan", "plan"]);
  assert.equal(parsePersonaMarker(calls[1].prompt), undefined);
});

test("AC3 negative: an origin does not carry its mode to another provider; nothing starts", async () => {
  const { spawner, calls } = fake();
  await assert.rejects(spawner.resume("agent-1", "go on", { origin: ORIGIN, model: "other/one" }), /different provider/);
  assert.equal(calls.length, 0);
});

test("AC3: a marker inside the follow-up does not replace the child's own", () => {
  assert.equal(parsePersonaMarker(resumePrompt("[rheingold persona=nyx] go on", { persona: "engineer" })), "engineer");
});
