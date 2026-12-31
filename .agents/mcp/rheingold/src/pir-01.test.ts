/*
 * ---metadata---
 * type: test
 * @description: PIR-01, Pi and the Free family are gone: a spawn without a model family is refused before any provider is asked and is not logged; a child that ran on Pi is a failed resume with its reason, never another model; its old log lines stay readable.
 * @depends: testkit/spawn-process.test.ts, features/spawn/index.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: create (PIR-01)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as spawn from "./features/spawn/index.ts";
import { boot, memoryLog, NOW } from "./testkit/spawn-process.test.ts";

const PI = { model: "x/one:free", requested: "openrouter/x/one:free", route: "pi", family: "free" };

test("PIR-01 AC1: no model or no family -> refused with the families named, no provider asked, nothing logged", async () => {
  for (const model of ["", " ", "openrouter/x/one:free", "free", "pi", "opus"]) {
    const log = memoryLog();
    const mcp = boot(log);
    await assert.rejects(() => mcp.spawn(model), /Nothing was started\. Name one as claude\/<alias>, gpt\/<model> or gemini\/<model>/, JSON.stringify(model));
    assert.deepEqual([mcp.calls.length, log.lines().length], [0, 0], JSON.stringify(model));
  }
});

test("PIR-01 AC2: a child that ran on Pi -> failed with the reason, no provider asked, no switch offered", async () => {
  const log = memoryLog("pi", PI);
  const mcp = boot(log);
  const out = await mcp.resume();
  assert.deepEqual([out.status, out.failure?.reason, out.persona, out.switchHint, mcp.calls.length], ["failed", "model-unavailable", "engineer", undefined, 0]);
  assert.match(out.failure?.raw ?? "", /names no model family\. Nothing was started/);
  await assert.rejects(() => mcp.resume("c1", "claude/opus"), /different provider/, "its session is on Pi, no other model can go on with it");
  assert.equal(mcp.ran().length, 0);
});

test("PIR-01 AC3: the old Pi runs stay in spawn_log", () => {
  const log = memoryLog("pi", PI);
  assert.deepEqual(spawn.queryLog(log.read, {}, NOW).map((e) => e.provider), ["pi"]);
});
