/*
 * ---metadata---
 * type: test
 * @description: GAT-07b, AC5 and the way of the task from spawn_agent to the prompt of the child, with the real spawner over a fake provider and real log files.
 * @depends: @rheingold/spawn, features/gates/index.ts, features/spawn/index.ts, infra/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-07b)
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { childPrompt, parseRunMarker, resumePrompt, type Provider } from "@rheingold/spawn";
import * as gates from "./features/gates/index.ts";
import * as spawn from "./features/spawn/index.ts";
import { createFs, createPaths } from "./infra/index.ts";

const NOW = new Date("2026-12-22T12:00:00.000Z");
const MODEL = "codex/one";

/** The spawn tools' use cases as a server started now has them; `state` = what the gate engine says of a task. */
function server(state: spawn.SpawnDeps["taskState"] = () => "open", root = mkdtempSync(join(tmpdir(), "gat07b-"))) {
  const prompts: string[] = [];
  const log = spawn.createProviderLog(createFs(), createPaths(root), { error: (text) => assert.fail(text) });
  const run = (prompt: string, agentId: string) => (prompts.push(prompt), { agentId, runId: `${agentId}@${prompts.length}${Math.random()}`, status: "finished", modelId: MODEL, billedTokens: 5 });
  const provider: Provider = {
    id: "codex", prefix: "codex/", startup: "marker", rules: { defaultModel: MODEL, isIncluded: () => true, paidHint: "" },
    models: async () => [MODEL, "codex/two"].map((id) => ({ id, displayName: id, aliases: [] })), status: async () => ({ loggedIn: true }),
    spawn: async (r) => run(r.prompt, "c1"), resume: async (id, prompt) => run(prompt, id)
  };
  const deps: spawn.SpawnDeps = {
    names: { userName: "the user", knowledge: "k" }, log: { append: () => undefined }, now: () => NOW, providerLog: log, taskId: gates.taskId, taskState: state,
    stop: { path: "stop.md", exists: () => false, read: () => undefined, write: () => undefined },
    spawner: spawn.createChildSpawner(root, () => true, () => undefined, [provider])
  };
  return { deps, prompts, log, root };
}
const ask = { persona: "critic", task: "Review", model: MODEL };

test("AC5: spawn_agent without taskId -> the prompt is the same text as before", async () => {
  const s = server(() => assert.fail("no task, no question"));
  const out = await spawn.spawnChild(s.deps, ask);
  await spawn.resumeChild(s.deps, "c1", "Go on");
  assert.deepEqual(s.prompts, [
    childPrompt({ persona: "critic", task: "Review", startup: "marker", provider: "codex", model: MODEL }),
    resumePrompt("Go on", { persona: "critic", task: "Review" })
  ]);
  for (const prompt of s.prompts) assert.match(prompt, /^\[rheingold persona=critic\]\nYou are /);
  assert.deepEqual(["taskId" in out, "taskNote" in out], [false, false]);
});

test("AC5 negative: a log line with runId 123 -> spawn_resume works, the line counts for nobody", async () => {
  const s = server();
  await spawn.spawnChild(s.deps, { ...ask, taskId: "EDT-06" });
  const odd = { time: "2026-12-01T00:00:00.000Z", host: "mcp", persona: "x", provider: "codex", model: "m", task: "t", status: "finished", first: true, taskId: "EDT-06", tokens: 900, runId: 123 };
  s.log.append("codex", "2026-12", `${JSON.stringify(odd)}\n`);
  assert.equal((await spawn.resumeChild(server(undefined, s.root).deps, "c1", "Go on")).taskId, "EDT-06");
  assert.equal(spawn.taskSpend(s.log, "EDT-06", NOW).tokens, 5);
});

test("AC1: the task and the model reach the first prompt and every resume, also after a restart and with another model", async () => {
  const s = server();
  await spawn.spawnChild(s.deps, { ...ask, taskId: "edt-06" });
  await spawn.resumeChild(s.deps, "c1", "Go on");
  const later = server(undefined, s.root);
  await spawn.resumeChild(later.deps, "c1", "Go on", "codex/two");
  assert.deepEqual([...s.prompts, ...later.prompts].map(parseRunMarker), [{ task: "EDT-06", model: MODEL }, { task: "EDT-06", model: MODEL }, { task: "EDT-06", model: "codex/two" }]);
});

test("AC1: a task without a record is counted and said; one that cannot be read starts nobody", async () => {
  const s = server(() => "unknown");
  assert.equal((await spawn.spawnChild(s.deps, { ...ask, taskId: "EDT-06" })).taskNote, "Counted for EDT-06, not bound: the gate engine has no such task.");
  const broken = server(() => ({ problem: "The record is broken." }), s.root);
  await assert.rejects(spawn.spawnChild(broken.deps, { ...ask, taskId: "EDT-06" }), /Nothing was started for EDT-06: The record is broken/);
  await assert.rejects(spawn.resumeChild(broken.deps, "c1", "Go on"), /Nothing was started for EDT-06/);
  assert.deepEqual(broken.prompts, []);
});
