/*
 * ---metadata---
 * type: test
 * @description: Per-provider spawn logs (ADR 0018 point 6, SMF-03 3f) with fakes: JSON lines (task cut, undefined dropped), torn lines skipped, month ranges, spawn_log filter and order, queryLog defaults, the month's charged sum per route, a spawn writing its provider line, and the route cap stopping a run before it starts without writing the stop file.
 * @depends: features/spawn/index.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as spawn from "./index.ts";

const entry = (over: Partial<spawn.ProviderLogEntry> = {}): spawn.ProviderLogEntry => ({
  time: "2026-12-19T12:00:00.000Z", host: "mcp", persona: "engineer", model: "codex/gpt-6-luna", provider: "codex", task: "t", status: "finished", ...over
});

test("toLine cuts the task to 80 characters and drops undefined; parseLines skips torn lines", () => {
  const line = spawn.toLine(entry({ task: `a\nb ${"x".repeat(200)}`, reason: undefined }));
  const back = spawn.parseLines(`${line}{"torn":\n${line}`);
  assert.equal(back.length, 2);
  assert.equal(back[0].task.length, 80);
  assert.ok(back[0].task.startsWith("a b "));
  assert.equal("reason" in back[0], false);
});

test("monthsBetween spans years and is capped", () => {
  assert.deepEqual(spawn.monthsBetween("2026-11-20", "2027-01-02"), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(spawn.monthsBetween("2026-12-01", "2026-12-31"), ["2026-12"]);
  assert.equal(spawn.monthsBetween("2020-01-01", "2030-01-01").length, 24);
});

test("filterEntries filters by every field and returns newest first", () => {
  const all = [
    entry({ time: "2026-12-18T10:00:00.000Z" }),
    entry({ time: "2026-12-19T10:00:00.000Z", provider: "google", status: "failed", reason: "quota-reached", persona: "planner" }),
    entry({ time: "2026-12-19T11:00:00.000Z" })
  ];
  assert.deepEqual(spawn.filterEntries(all, {}).map((e) => e.time.slice(8, 13)), ["19T11", "19T10", "18T10"]);
  assert.equal(spawn.filterEntries(all, { reason: "quota-reached" })[0].persona, "planner");
  assert.equal(spawn.filterEntries(all, { provider: "codex", from: "2026-12-19" }).length, 1);
  assert.equal(spawn.filterEntries(all, { limit: 1 }).length, 1);
});

test("queryLog reads this month of every provider by default", () => {
  const files: Record<string, string> = { "codex/2026-12": spawn.toLine(entry()), "google/2026-11": spawn.toLine(entry({ provider: "google", time: "2026-11-30T09:00:00.000Z" })) };
  const read = (p: string, m: string) => files[`${p}/${m}`];
  assert.equal(spawn.queryLog(read, {}, new Date("2026-12-19T15:00:00Z")).length, 1);
  assert.equal(spawn.queryLog(read, { from: "2026-11-01" }, new Date("2026-12-19T15:00:00Z")).length, 2);
});

test("monthCharged sums chargedUsd on one route only", () => {
  const month = [entry({ route: "codex", chargedUsd: 1.5 }), entry({ route: "codex", chargedUsd: 2 }), entry({ route: "google", chargedUsd: 9 })];
  assert.equal(spawn.monthCharged(month, "codex"), 3.5);
});

function deps(routeCap?: number, existing = "") {
  const lines: Record<string, string> = { "codex/2026-12": existing };
  const stopText: { text?: string } = {};
  let spawned = 0;
  const spawner: spawn.Spawner = {
    routeOf: () => ({ family: "gpt", route: "codex", ...(routeCap ? { capUsd: routeCap } : {}) }),
    spawn: async (input) => {
      spawned += 1;
      return { agentId: "a1", modelId: "openrouter/x", persona: input.persona, family: "gpt", route: "codex", provider: "codex", status: "finished", chargedCents: 150 };
    },
    resume: async () => ({ status: "finished" }),
    models: async () => [],
    status: async () => ({})
  };
  return {
    lines,
    stopText,
    spawned: () => spawned,
    deps: {
      names: { userName: "the user", knowledge: "knowledge" },
      spawner,
      log: { append: () => undefined },
      stop: { path: "logs/stop.md", exists: () => stopText.text !== undefined, read: () => stopText.text, write: (t: string) => void (stopText.text = t) },
      providerLog: { append: (p: string, m: string, line: string) => void (lines[`${p}/${m}`] = (lines[`${p}/${m}`] ?? "") + line), read: (p: string, m: string) => lines[`${p}/${m}`] },
      now: () => new Date("2026-12-19T12:00:00Z")
    }
  };
}

test("a run writes one line to its provider's month log; a capped route does not write the stop file", async () => {
  const d = deps(20);
  await spawn.spawnChild(d.deps, { persona: "engineer", task: "build", parentSession: "p1" });
  const [line] = spawn.parseLines(d.lines["codex/2026-12"]);
  assert.equal(line.parentSession, "p1");
  assert.equal(line.chargedUsd, 1.5);
  assert.equal(line.route, "codex");
  assert.equal(d.stopText.text, undefined);
});

test("the route cap stops a run before it starts and logs it as cap-reached", async () => {
  const d = deps(3, spawn.toLine(entry({ provider: "codex", route: "codex", chargedUsd: 3 })));
  const out = await spawn.spawnChild(d.deps, { persona: "engineer", task: "build" });
  assert.equal(out.status, "failed");
  assert.equal(out.failure?.reason, "cap-reached");
  assert.equal(d.spawned(), 0);
  assert.equal(spawn.parseLines(d.lines["codex/2026-12"]).at(-1)?.reason, "cap-reached");
});
