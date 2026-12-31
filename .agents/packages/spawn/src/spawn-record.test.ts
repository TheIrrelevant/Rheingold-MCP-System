/*
 * ---metadata---
 * type: test
 * @description: spawn-agy-fixes AC3: a child whose first run failed but returned a real agent id is still recorded, so its resume keeps the spawn model and mode instead of the default model in plan mode; a failed resume keeps the record for the next follow-up; controls: an "unknown" agent id is not recorded and an unrecorded child still resumes on the default model in plan mode.
 * @depends: spawner.ts, provider.ts, policy.ts
 * last-updated: 2026-12-21
 * last-model: claude-opus-5-5
 * last-change: create (spawn-agy-fixes 01d)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelRules } from "./policy.ts";
import type { Provider, RunOutcome } from "./provider.ts";
import { createSpawner, isChildId } from "./spawner.ts";

const rules: ModelRules = { defaultModel: "free-2.5", isIncluded: () => true, paidHint: "bills credit" };
const catalog = [{ id: "free-2.5", displayName: "Free", aliases: [] }, { id: "free-big-4.7", displayName: "Big", aliases: ["big"] }];

function fake(spawnStatus: RunOutcome["status"], agentId = "agent-1", resumeStatus: RunOutcome["status"] = "finished") {
  const calls: Array<{ modelId?: string; mode?: string }> = [];
  const provider: Provider = {
    id: "fake",
    rules,
    models: async () => catalog,
    status: async () => ({ loggedIn: true }),
    spawn: async () => ({ agentId, runId: "r1", status: spawnStatus, error: spawnStatus === "error" ? "cancelled" : undefined }),
    resume: async (id, _p, _c, modelId, mode) => {
      calls.push({ modelId, mode });
      return { agentId: id, runId: "r2", status: resumeStatus };
    }
  };
  return { spawner: createSpawner(provider, "/ws", () => true), calls };
}

test("AC3: a failed first run with a real agent id is recorded and resumes on its model and mode", async () => {
  const { spawner, calls } = fake("error");
  await spawner.spawn({ persona: "planner", task: "x", model: "big", mode: "agent" });
  assert.equal(spawner.modelFor("agent-1"), "free-big-4.7");
  await spawner.resume("agent-1", "continue");
  assert.deepEqual(calls[0], { modelId: "free-big-4.7", mode: "agent" });
});

test("AC3: a failed resume keeps the record for the next follow-up", async () => {
  const { spawner, calls } = fake("error", "agent-1", "error");
  await spawner.spawn({ persona: "planner", task: "x", model: "big", mode: "agent" });
  await spawner.resume("agent-1", "again");
  await spawner.resume("agent-1", "and again");
  assert.deepEqual(calls[1], { modelId: "free-big-4.7", mode: "agent" });
});

test("AC3 control: an unknown agent id is not recorded; an unrecorded child resumes on the default model in plan mode", async () => {
  assert.equal(isChildId("unknown"), false);
  assert.equal(isChildId(undefined), false);
  const { spawner, calls } = fake("error", "unknown");
  await spawner.spawn({ persona: "planner", task: "x", model: "big", mode: "agent" });
  assert.equal(spawner.modelFor("unknown"), undefined);
  await spawner.resume("other", "next");
  assert.deepEqual(calls[0], { modelId: "free-2.5", mode: "plan" });
});
