/*
 * ---metadata---
 * type: test
 * @description: spawn-agy-fixes AC4: spawn_resume without a model and without a spawner record (MCP restart, or a first run the old spawner never recorded) continues on the model of the child's first logged run, never on the default route; a later wrong-model line does not win; a recorded child keeps its own model inside the spawner (nothing passed); an explicit model still wins; no log line leaves the model open as before.
 * @depends: features/spawn/index.ts, features/spawn/logic/resume-persona.ts, features/spawn/logic/run.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as spawn from "./index.ts";
import { resumedModel } from "./logic/resume-persona.ts";

const NOW = new Date("2026-12-21T10:00:00Z");
const line = (model: string, runId: string, time: string, persona = "planner") =>
  JSON.stringify({ time, host: "mcp", persona, runId, family: "gemini", model, provider: "google", task: "t", status: "failed" });
const SPAWN = line("gemini/gemini-4-neon-high", "cd52@1", "2026-12-21T09:39:52.000Z");
const WRONG = line("nvidia/nemotron-3-ultra-550b-a55b:free", "cd52@2", "2026-12-21T09:40:20.000Z", "resume");

function store(files: Record<string, string[]>) {
  const data = new Map(Object.entries(files).map(([k, v]) => [k, v.join("\n")]));
  return {
    append: (p: string, m: string, t: string) => data.set(`${p}|${m}`, [data.get(`${p}|${m}`), t].filter(Boolean).join("\n")),
    read: (p: string, m: string) => data.get(`${p}|${m}`)
  };
}

function run(providerLog: ReturnType<typeof store>, recorded?: string) {
  const passed: Array<string | undefined> = [];
  const spawner: spawn.Spawner = {
    modelFor: () => recorded,
    spawn: async () => ({ status: "finished" }),
    resume: async (_id, _m, model) => {
      passed.push(model);
      return { agentId: "cd52", runId: "cd52@3", modelId: model ?? recorded, status: "finished" };
    },
    models: async () => [],
    status: async () => ({ loggedIn: true })
  };
  const stop = { path: "logs/stop.md", exists: () => false, read: () => undefined, write: () => undefined };
  const deps = { names: { userName: "the user", knowledge: "k" }, spawner, log: { append: () => undefined }, stop, now: () => NOW, providerLog };
  return { passed, resume: (model?: string) => spawn.resumeChild(deps, "cd52", "continue", model) };
}

test("AC4: an unrecorded child resumes on its first logged model, not the default route", async () => {
  const r = run(store({ "google|2026-12": [SPAWN], "pi|2026-12": [WRONG] }));
  await r.resume();
  assert.deepEqual(r.passed, ["gemini/gemini-4-neon-high"]);
  assert.equal(resumedModel(store({ "google|2026-12": [SPAWN], "pi|2026-12": [WRONG] }), "cd52", NOW), "gemini/gemini-4-neon-high");
});

test("AC4: a recorded child keeps its model inside the spawner; an explicit model wins", async () => {
  const recorded = run(store({ "google|2026-12": [SPAWN] }), "gemini/gemini-4-neon-high");
  await recorded.resume();
  assert.deepEqual(recorded.passed, [undefined]);
  const explicit = run(store({ "google|2026-12": [SPAWN] }));
  await explicit.resume("gemini/gemini-4-neon-low");
  assert.deepEqual(explicit.passed, ["gemini/gemini-4-neon-low"]);
});

test("AC4 control: no log line and no record leave the model open, as before", async () => {
  const r = run(store({}));
  await r.resume();
  assert.deepEqual(r.passed, [undefined]);
  assert.equal(resumedModel(undefined, "cd52", NOW), undefined);
  assert.equal(resumedModel(store({ "google|2026-12": [line("n/a", "cd52@1", "2026-12-21T09:00:00.000Z")] }), "cd52", NOW), undefined);
});
