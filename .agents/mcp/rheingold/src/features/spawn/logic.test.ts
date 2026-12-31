/*
 * ---metadata---
 * type: test
 * @description: Spawn feature use cases with fakes: usage parsing and the Claude spawn block, log cells and rows, the charge stop file, logRun / spawnChild with a fake Spawner, and the sub-agent watch over SessionPort, UsageSnapshot and Transcript.
 * @depends: features/spawn/index.ts, features/session/index.ts, infra/fakes.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionStore } from "../session/index.ts";
import { memoryTempStore } from "../../infra/fakes.ts";
import * as spawn from "./index.ts";

const NOW = 1_800_000_000;
const names = { userName: "the user", knowledge: "knowledge" };
const snapshot = (weekly: number, age = 30) => JSON.stringify({ at: NOW - age, rate_limits: { seven_day: { used_percentage: weekly } } });

function stopStore(): spawn.SpawnStopStore & { text?: string } {
  const s: spawn.SpawnStopStore & { text?: string } = {
    path: "logs/stop.md",
    exists: () => s.text !== undefined,
    read: () => s.text,
    write: (t) => {
      s.text = t;
    }
  };
  return s;
}

test("usage: fresh, stale, broken, over the limit", () => {
  assert.equal(spawn.weeklyCell(spawn.parseUsage(snapshot(34.4), NOW)), "34%");
  assert.equal(spawn.parseUsage(snapshot(3, 9999), NOW).fresh, false);
  assert.equal(spawn.parseUsage("broken", NOW).fresh, false);
  assert.match(spawn.claudeSpawnBlock(spawn.parseUsage(undefined, NOW), names) ?? "", /unreadable.*or wait, or ask the user\./);
  assert.match(spawn.claudeSpawnBlock(spawn.parseUsage(snapshot(95), NOW), names) ?? "", /95% \(limit 90%\)/);
  assert.equal(spawn.claudeSpawnBlock(spawn.parseUsage(snapshot(10), NOW), names), undefined);
});

test("log cells and a Berlin-time row with pipes and spaces cleaned", () => {
  assert.equal(spawn.tokenCell(123456), "123k");
  assert.equal(spawn.durationCell(190000), "3m 10s");
  const row = spawn.formatRow({ host: "mcp", provider: "codex", model: "m", persona: "p", task: "a | b\n c", before: "x", after: "y", result: "done", at: new Date("2026-11-29T12:00:00Z") });
  assert.equal(row, "| 2026-11-29 13:00 | mcp | codex | m | p | a / b c | x | y | n/a | n/a | done |");
});

test("a charged run writes the stop file and stops later spawns", async () => {
  const stop = stopStore();
  const rows: string[] = [];
  const spawner: spawn.Spawner = {
    spawn: async (input) => ({ agentId: "a1", modelId: "free-model", persona: input.persona, status: "finished", chargedCents: 2.5 }),
    resume: async () => ({ status: "finished", chargedCents: 0 }),
    models: async () => [],
    status: async () => ({ loggedIn: true })
  };
  const deps = { names, spawner, log: { append: (_head: string, row: string) => rows.push(row) }, stop, now: () => new Date("2026-11-29T12:00:00Z") };
  await spawn.spawnChild(deps, { persona: "amy", task: "build" });
  assert.match(rows[0], /\| amy \| build \| n\/a \| n\/a \| n\/a \| n\/a \| finished, charged 2.5c \|$/);
  assert.match(stop.text ?? "", /the user reviews/);
  assert.match(stop.text ?? "", /amy \(free-model, agent a1\) was charged 2.5c/);
  await assert.rejects(() => spawn.resumeChild(deps, "a1", "more"), /stopped: a run was charged \(logs\/stop\.md\)\. Tell the user/);
  assert.equal(spawn.recordCharge(stopStore(), 0, "x", new Date(), "the user"), false);
});

test("sub-agent watch: budget gate, pending start, one log row on stop", () => {
  const session = createSessionStore(memoryTempStore());
  const rows: string[] = [];
  const deps = (weekly: number) => ({
    names,
    usage: { read: () => snapshot(weekly) },
    transcript: { tail: () => undefined, text: () => '{"message":{"id":"m1","model":"claude-x","usage":{"input_tokens":1500}}}' },
    session,
    log: { append: (_head: string, row: string) => rows.push(row) }
  });
  assert.equal(spawn.onAgentSpawn(deps(95), "s1", {}, NOW * 1000).allow, false);
  assert.equal(spawn.onAgentSpawn(deps(20), "s1", { subagent_type: "clara", description: "copy" }, NOW * 1000).allow, true);
  assert.equal(session.read("s1").pendingSpawns?.length, 1);
  spawn.onSubagentStop(deps(20), "s1", "clara", "/t.jsonl", NOW * 1000 + 65000, new Date("2026-11-29T12:00:00Z"));
  assert.equal(session.read("s1").pendingSpawns?.length, 0);
  assert.equal(rows[0], "| 2026-11-29 13:00 | claude | claude-code | claude-x | clara | copy | 20% | 20% | 2k | 1m 5s | done |");
});

test("ADR 0017: provider per model, budget cell, shell spawns sent to spawn_agent", () => {
  assert.equal(spawn.providerOf("openrouter/x:free"), "none");
  assert.equal(spawn.providerOf(undefined), "none");
  assert.equal(spawn.budgetCell("none", { fresh: false }), "n/a");
  assert.equal(spawn.providerOf("codex/gpt-6.3-astra"), "codex");
  assert.equal(spawn.providerOf("Claude"), "claude");
  assert.equal(spawn.budgetCell("codex", { fresh: false }), "chatgpt plan");
  assert.equal(spawn.budgetCell("claude", spawn.parseUsage(snapshot(41), NOW)), "41%");
  const hit = (c: string) => spawn.shellSpawn(c);
  assert.equal(hit('claude -p "hi"'), "claude -p");
  assert.equal(hit("env -u K claude --print --model haiku x"), "claude -p");
  assert.equal(hit("cd /w && ~/.local/bin/codex ex" + "ec --json hi"), "codex exec");
  assert.equal(hit("timeout 60 codex ex" + "ec -m x hi"), "codex exec");
  assert.equal(hit("echo $(claude -p hi)"), "claude -p");
  for (const c of ["claude auth status", "codex login status", "grep -n claude notes.md", 'git commit -m "fix codex ex' + 'ec parsing"', "cat > f <<EOF\nclaude -p x\nEOF"]) {
    assert.equal(hit(c), undefined, c);
  }
});

test("ADR 0017: a Claude child passes the weekly gate and logs its provider and percent", async () => {
  const rows: string[] = [];
  let weekly = 95;
  const spawner: spawn.Spawner = {
    modelFor: () => "claude/opus",
    spawn: async (input) => ({ agentId: "c1", modelId: input.model ?? "free-model", persona: input.persona, status: "finished", billedTokens: 10 }),
    resume: async () => ({ status: "finished" }),
    models: async () => [],
    status: async () => ({ loggedIn: true })
  };
  const deps = {
    names, spawner, stop: stopStore(), usage: { read: () => snapshot(weekly) },
    log: { append: (_head: string, row: string) => rows.push(row) }, now: () => new Date(NOW * 1000)
  };
  assert.match((await spawn.spawnChild(deps, { persona: "amy", task: "t", model: "claude/opus" })).failure?.raw ?? "", /Spawn budget: Claude weekly usage is 95%/);
  assert.match((await spawn.resumeChild(deps, "c1", "continue")).failure?.raw ?? "", /Spawn budget/);
  assert.equal(rows.splice(0).length, 2);
  weekly = 40;
  await spawn.spawnChild(deps, { persona: "amy", task: "t", model: "claude/opus" });
  assert.match(rows[0], /\| mcp \| claude \| claude\/opus \| amy \| t \| 40% \| 40% \|/);
  await spawn.spawnChild(deps, { persona: "amy", task: "t", model: "codex/gpt-6.3-astra" });
  assert.match(rows[1], /\| codex \| codex\/gpt-6.3-astra \| amy \| t \| chatgpt plan \| chatgpt plan \|/);
});

test("a failed run is logged with its provider, reason class and no charge", async () => {
  const rows: string[] = [];
  const spawner: spawn.Spawner = {
    spawn: async (input) => ({ persona: input.persona, modelId: "gemini/gemini-4-neon-low", provider: "google", status: "failed", failure: { reason: "quota-reached", raw: "Gemini quota at 0%" } }),
    resume: async () => ({ status: "finished" }),
    models: async () => [],
    status: async () => ({ loggedIn: true })
  };
  const deps = { names, spawner, log: { append: (_head: string, row: string) => rows.push(row) }, stop: stopStore(), now: () => new Date("2026-12-19T12:00:00Z") };
  const out = await spawn.spawnChild(deps, { persona: "planner", task: "plan", model: "gemini/gemini-4-neon-low" });
  assert.equal(out.status, "failed");
  assert.match(rows[0], /\| google \| gemini\/gemini-4-neon-low \| planner \| plan \| google plan \| google plan \| n\/a \| n\/a \| failed \(quota-reached\), charged n\/a \|$/);
  assert.equal(deps.stop.exists(), false);
});
