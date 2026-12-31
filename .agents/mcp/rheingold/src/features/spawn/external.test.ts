/*
 * ---metadata---
 * type: test
 * @description: Child spawner over the route table (ADR 0018, SMF-03 3e), without starting a CLI: a table line naming an unbuilt route returns status failed with the route, the reason text and the switch sentence before any provider runs; validation errors still throw.
 * @depends: features/spawn/external.ts
 * last-updated: 2026-12-19
 * last-model: claude-opus-5-5
 * last-change: create (SMF-03 3e)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createChildSpawner } from "./external.ts";

const TABLE = "| Family | Route | Cap | Since | By |\n|---|---|---|---|---|\n| GPT | cursor | - | 2027-01-10 | the user |\n";

test("an unbuilt route fails with reason text and switch sentence, nothing starts", async () => {
  const spawner = createChildSpawner("/nowhere", () => true, () => TABLE);
  const out = await spawner.spawn({ persona: "engineer", task: "review", model: "gpt/gpt-6-luna" });
  assert.equal(out.status, "failed");
  assert.equal(out.family, "gpt");
  assert.equal(out.route, "cursor");
  assert.equal(out.failure?.reason, "unknown");
  assert.match(out.failure?.raw ?? "", /not built yet/);
  assert.match(out.switchHint ?? "", /GPT ->/);
});

test("resume on an unbuilt route fails the same way", async () => {
  const spawner = createChildSpawner("/nowhere", () => true, () => TABLE);
  const out = await spawner.resume("thread-1", "go on", "codex/gpt-6-luna");
  assert.equal(out.status, "failed");
  assert.equal(out.route, "cursor");
});

test("a caller mistake still throws: unknown persona on a built route", async () => {
  const spawner = createChildSpawner("/nowhere", () => false, () => TABLE);
  await assert.rejects(() => spawner.spawn({ persona: "nobody", task: "x", model: "claude/haiku" }), /Unknown persona/);
});
