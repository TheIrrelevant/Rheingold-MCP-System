/*
 * ---metadata---
 * type: test
 * @description: BUG-05: the answer for a child stopped at the time limit says how to get its report, and spawn_resume knows the child by its log line, also after a restart of the server. A child without an id gets no such hint.
 * @layer: test
 * @depends: features/spawn/external.ts, features/spawn/logic/run.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (BUG-05)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Provider } from "@rheingold/spawn";
import { createChildSpawner } from "./features/spawn/external.ts";
import { resumeChild, spawnChild, type SpawnDeps } from "./features/spawn/logic/run.ts";

function server(id: string, logs: Map<string, string>, calls: string[]): SpawnDeps {
  const stopped = { agentId: id, runId: `${id}@1`, status: "error", error: "timeout after 1200000 ms", failure: { reason: "timeout" as const, raw: "timeout after 1200000 ms" }, modelId: "codex/x" };
  const provider: Provider = {
    id: "codex", prefix: "codex/", startup: "marker",
    rules: { defaultModel: "codex/x", isIncluded: () => true, paidHint: "" },
    models: async () => [{ id: "codex/x", displayName: "x", aliases: ["codex"] }],
    status: async () => ({ loggedIn: true }),
    spawn: async () => stopped,
    resume: async (agentId, _prompt, _cwd, _model, mode) => (calls.push(`${agentId} ${mode}`), { agentId, runId: `${agentId}@2`, status: "finished", result: "the report" })
  };
  return {
    names: { userName: "the user", advisorName: "A" } as unknown as SpawnDeps["names"],
    spawner: createChildSpawner("/nowhere", () => true, () => undefined, [provider]),
    log: { append: () => undefined },
    stop: { path: "stop.md", exists: () => false, read: () => undefined, write: () => undefined },
    now: () => new Date("2026-12-24T12:00:00Z"),
    providerLog: { append: (name, month, line) => void logs.set(`${name} ${month}`, `${logs.get(`${name} ${month}`) ?? ""}${line}\n`), read: (name, month) => logs.get(`${name} ${month}`) }
  };
}

test("BUG-05: a child stopped at the limit is named with the way to its report, also after a restart", async () => {
  const [logs, calls] = [new Map<string, string>(), [] as string[]];
  const out = await spawnChild(server("child-5", logs, calls), { persona: "critic", task: "review", model: "gpt/x", mode: "agent" });
  assert.deepEqual([out.status, out.failure?.reason, out.agentId], ["failed", "timeout", "child-5"]);
  assert.match(out.resumeHint ?? "", /spawn_resume.*child-5.*report/);
  const next = await resumeChild(server("child-5", logs, calls), "child-5", "Write your report now.");
  assert.deepEqual([next.status, next.persona, calls], ["finished", "critic", ["child-5 agent"]]);
});

test("BUG-05 negative: without an id there is nothing to resume", async () => {
  const out = await spawnChild(server("unknown", new Map(), []), { persona: "critic", task: "review", model: "gpt/x" });
  assert.deepEqual([out.status, out.resumeHint], ["failed", undefined]);
});
