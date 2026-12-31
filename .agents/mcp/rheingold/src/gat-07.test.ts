/*
 * ---metadata---
 * type: test
 * @description: GAT-07 (step file docs/active/rheingold/gate-engine/gate-engine-07.md), AC1 to AC3: a run counts for the task its caller named and its resumes too, each once; gate_status shows the tokens, the soft limit and missing usage; the total comes from the logs alone.
 * @depends: features/gates/index.ts, features/spawn/index.ts, testkit/gate-live.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the spawner gets the task
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import * as spawn from "./features/spawn/index.ts";
import { createConfig } from "./infra/config.ts";
import { createFs, createPaths } from "./infra/index.ts";
import { live } from "./testkit/gate-live.test.ts";
import { agent, INPUT, record, workspace } from "./testkit/gate-tasks.test.ts";

type Entry = spawn.ProviderLogEntry;
const NOW = new Date("2026-12-22T12:00:00.000Z");
const row = (runId: string | undefined, tokens: number | undefined, over: Partial<Entry> = {}): Entry =>
  ({ time: NOW.toISOString(), host: "mcp", persona: "critic", provider: "claude", model: "m", task: "t", status: "finished", taskId: "EDT-06", ...(runId ? { runId } : {}), ...(tokens === undefined ? {} : { tokens }), ...over });

/** The spawn tools' use cases on real log files; every run answers with the next of `tokens`. */
function children(root = mkdtempSync(join(tmpdir(), "gat07-")), provider = "claude") {
  const log = spawn.createProviderLog(createFs(), createPaths(root), { error: (text) => assert.fail(text) });
  const tokens: Array<number | undefined> = [];
  const asked: object[] = [];
  let n = 0;
  const run = (agentId: string): spawn.RunReport => ({ agentId, runId: `${agentId}@${(n += 1)}`, provider, modelId: `${provider}/m`, requestedModel: `${provider}/m`, mode: "plan", status: "finished", billedTokens: tokens.shift() });
  /** A server started now: it knows no child. */
  const boot = (): spawn.SpawnDeps => ({
    names: { userName: "the user", knowledge: "knowledge" }, log: { append: () => undefined }, now: () => NOW, providerLog: log, taskId: gates.taskId,
    stop: { path: "stop.md", exists: () => false, read: () => undefined, write: () => undefined },
    usage: { read: () => JSON.stringify({ at: NOW.getTime() / 1000, rate_limits: { seven_day: { used_percentage: 1 } } }) },
    spawner: { spawn: async (input) => (asked.push(input), run(`c${asked.length}`)), resume: async (id) => run(id), models: async () => [], status: async () => ({}) }
  });
  const spent = (task = "EDT-06") => spawn.taskSpend(log, task, NOW);
  return { root, log, tokens, asked, boot, spent };
}

test("AC1: two runs of 100 and 50 tokens -> task total 150", async () => {
  const c = children(undefined, "claude");
  const deps = c.boot();
  c.tokens.push(100, 50, 7);
  const first = await spawn.spawnChild(deps, { persona: "critic", task: "Review", taskId: " edt-06 " });
  assert.equal(first.taskId, "EDT-06", "said back, in the form of the gate engine");
  assert.deepEqual(c.asked, [{ persona: "critic", task: "Review", model: undefined, taskId: "EDT-06" }], "the spawner gets it for the child (GAT-07b)");
  assert.equal((await spawn.resumeChild(deps, "c1", "Round 2")).taskId, "EDT-06", "a resume counts for the task of its child");
  await spawn.spawnChild(deps, { persona: "critic", task: "Something for EDT-06" });
  assert.deepEqual(c.spent(), { tokens: 150, runs: 2, unknownRuns: 0 }, "the run that names no task is not guessed from its text");
});

test("AC1 negative: duplicate log row or unrelated run -> no double count", async () => {
  const rows = [row("a@1", 100), row("a@1", 100), row("a@2", 50), row("b@1", 9, { taskId: "EDT-07" }), row("c@1", 9, { taskId: undefined }), row(undefined, 0, { status: "failed", reason: "login-missing" })];
  assert.deepEqual(spawn.spendOf(rows, "EDT-06"), { tokens: 150, runs: 2, unknownRuns: 0 });
  const c = children();
  await assert.rejects(spawn.spawnChild(c.boot(), { persona: "critic", task: "t", taskId: "the editor" }), /"the editor" is no task id; nothing was started/);
  assert.deepEqual([c.asked, c.spent().runs], [[], 0]);
});

test("AC1: a child of Codex or Gemini counts with its last run, which has the whole session", () => {
  for (const provider of ["codex", "google"]) {
    const at = (minute: number) => ({ provider, time: `2026-12-22T12:0${minute}:00.000Z` });
    const rows = [row("a@2", 1239, at(2)), row("a@1", 576, at(1)), row("b@1", 10, at(1))];
    assert.deepEqual(spawn.spendOf(rows, "EDT-06"), { tokens: 1249, runs: 3, unknownRuns: 0 }, provider);
    assert.deepEqual(spawn.spendOf([...rows, row("a@3", 0, at(3))], "EDT-06"), { tokens: 1249, runs: 4, unknownRuns: 1 }, "a last run without usage is missing");
    assert.deepEqual(spawn.spendOf([row("a@1", 0, at(1)), row("a@2", 40, at(2))], "EDT-06"), { tokens: 40, runs: 2, unknownRuns: 0 }, "a later total has the earlier run");
  }
  assert.deepEqual(spawn.spendOf([row("unknown@1", 5, { provider: "codex" }), row("unknown@2", 6, { provider: "codex" })], "EDT-06"), { tokens: 11, runs: 2, unknownRuns: 0 }, "runs without a session are no child");
  assert.deepEqual(spawn.spendOf([row("abc", 100, { provider: "codex" }), row("abd", 80, { provider: "codex" })], "EDT-06"), { tokens: 180, runs: 2, unknownRuns: 0 }, "run ids that name no child are not merged");
});

test("AC1: a child started long ago keeps its task", async () => {
  const c = children(undefined, "codex");
  const old = (runId: string, month: string, tokens: number, over: Partial<Entry> = {}) => c.log.append("codex", month, spawn.toLine(row(runId, tokens, { provider: "codex", model: "codex/m", time: `${month}-20T12:00:00.000Z`, ...over })));
  old("old@901", "2026-09", 100, { first: true });
  old("old@902", "2026-11", 130);
  c.tokens.push(180);
  assert.equal((await spawn.resumeChild(c.boot(), "old", "go on", "codex/m")).taskId, "EDT-06");
  assert.deepEqual(c.spent(), { tokens: 180, runs: 3, unknownRuns: 0 });
});

/** The status of an open task whose children used this. */
function status(spent: { tokens: number; runs: number; unknownRuns: number } | undefined, softTokens?: number) {
  const w = workspace();
  const deps = { ...w.boot(), ...(spent ? { spent: () => spent } : {}), softTokens };
  record(gates.openTask(deps, INPUT, agent("planner")));
  const out = gates.fullStatus(deps, "EDT-06");
  assert.ok(out.ok);
  return out;
}

test("AC2: 151 tokens against threshold 150 -> warning while work remains allowed", () => {
  const over = status({ tokens: 151, runs: 2, unknownRuns: 0 }, 150);
  assert.deepEqual([over.budget?.tokens, over.budget?.limit, over.budget?.usage], [151, 150, "complete"]);
  assert.match(over.budget?.warning ?? "", /EDT-06 used 151 tokens, over the soft limit of 150\. Nothing is stopped/);
  assert.deepEqual(over.actions, status(undefined).actions, "the same moves are open");
  assert.equal(status({ tokens: 150, runs: 1, unknownRuns: 0 }, 150).budget?.warning, undefined);
  assert.equal(status({ tokens: 9e9, runs: 1, unknownRuns: 0 }).budget?.warning, undefined, "no limit, no warning");
});

test("AC2: the limit comes from the config alone, not from the record", () => {
  const w = workspace();
  const deps = { ...w.boot(), spent: () => ({ tokens: 151, runs: 1, unknownRuns: 0 }), softTokens: 150 };
  const opened = record(gates.openTask(deps, INPUT, agent("planner")));
  writeFileSync(w.file("EDT-06"), JSON.stringify({ ...opened, budget: { tokens: 0, limit: 999 } }));
  const out = gates.fullStatus(deps, "EDT-06");
  assert.ok(out.ok);
  assert.deepEqual([out.budget?.limit, /over the soft limit of 150/.test(out.budget?.warning ?? "")], [150, true]);
});

test("AC2 negative: missing usage -> unknown or partial, never a zero-cost claim", () => {
  const unknown = status({ tokens: 0, runs: 1, unknownRuns: 1 }, 150).budget;
  assert.deepEqual([unknown?.tokens, unknown?.usage, unknown?.unknownRuns], [null, "unknown", 1]);
  const partial = status({ tokens: 151, runs: 2, unknownRuns: 1 }, 150).budget;
  assert.equal(partial?.usage, "partial");
  assert.match(partial?.warning ?? "", /used at least 151 tokens/);
  assert.deepEqual([status({ tokens: 0, runs: 0, unknownRuns: 0 }).budget?.usage, status(undefined).budget], ["no runs", null]);
});

test("AC3: restart after a retry -> same total and attempts; a task is counted across months", async () => {
  const c = children();
  c.tokens.push(undefined, 50);
  await spawn.spawnChild(c.boot(), { persona: "critic", task: "t", model: "claude/m", taskId: "EDT-06" });
  c.log.append("claude", "2026-11", spawn.toLine(row("old@1", 30, { time: "2026-11-30T12:00:00.000Z" })));
  assert.equal((await spawn.resumeChild(c.boot(), "c1", "again", "claude/m")).taskId, "EDT-06", "a new server takes it from the log");
  const want = { tokens: 80, runs: 3, unknownRuns: 1 };
  assert.deepEqual(c.spent(), want);
  assert.deepEqual(children(c.root).spent(), want, "another process reads the same");
});

test("AC3: a run counts however long ago it was logged", () => {
  const c = children();
  for (const month of ["2024-01", "2026-09"]) c.log.append("claude", month, spawn.toLine(row(`${month}@1`, 151, { time: `${month}-05T12:00:00.000Z` })));
  assert.deepEqual(c.spent(), { tokens: 302, runs: 2, unknownRuns: 0 });
});

test("AC3 negative: unbound historical rows -> no guessed task assignment", async () => {
  const c = children();
  c.tokens.push(5);
  c.log.append("claude", "2026-12", spawn.toLine(row("old@1", 100, { taskId: undefined, first: true, task: "Review EDT-06" })));
  const out = await spawn.resumeChild(c.boot(), "old", "go on with EDT-06", "claude/m");
  assert.equal("taskId" in out, false);
  assert.deepEqual(c.spent(), { tokens: 0, runs: 0, unknownRuns: 0 });
});

test("AC2: the real gate_status reads the logs and the limit of the workspace", async () => {
  const t = await live({});
  try {
    const log = spawn.createProviderLog(createFs(), createPaths(t.w.root), { error: (text) => assert.fail(text) });
    const now = new Date();
    log.append("codex", spawn.monthKey(now), spawn.toLine(row("a@1", 6_000_000, { provider: "codex", time: now.toISOString() })));
    t.configure({}, { softTokens: 5_000_000 });
    const call = await t.connect();
    assert.equal((await call("planner", "gate_open", { plan: INPUT.plan, repos: INPUT.repos, ui: false })).ok, true);
    const { budget } = (await call("planner", "gate_status", {})) as unknown as { budget: gates.TaskBudget };
    assert.deepEqual([budget.tokens, budget.limit, budget.runs, /over the soft limit/.test(budget.warning ?? "")], [6_000_000, 5_000_000, 1, true]);
  } finally {
    t.close();
  }
  assert.equal(createConfig(t.w.root, {}).gates?.softTokens, 5_000_000);
});
