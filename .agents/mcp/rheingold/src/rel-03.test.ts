/*
 * ---metadata---
 * type: test
 * @description: REL-03 through the real MCP adapter with counted fake providers. AC1: the requested alias is logged beside the release that ran, and a restart resumes on the alias; a release outside the catalog is refused, not replayed. AC2: a child without a record is routed by its logged origin; an unidentified one is refused before cap and budget. AC3: an exhausted or unreadable Claude budget is one logged failed run with its retry condition.
 * @depends: features/spawn/index.ts, testkit/spawn-process.test.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as spawn from "./features/spawn/index.ts";
import { boot, HAIKU, memoryLog, NOW, RESET, SECONDS, usage, type Line } from "./testkit/spawn-process.test.ts";

test("AC1: restart after pinned Haiku run", async () => {
  const log = memoryLog();
  await boot(log).spawn("claude/haiku");
  assert.deepEqual([log.lines()[0].model, log.lines()[0].requested], [HAIKU, "claude/haiku"]);
  const mcp = boot(log);
  await mcp.resume();
  assert.deepEqual(mcp.ran(), [{ kind: "resume", provider: "claude", model: "claude/haiku" }]);
  assert.equal(log.lines()[1].requested, "claude/haiku");
});

test("AC1: every provider's child resumes on its catalog id after a restart, also where the CLI reports another id", async () => {
  for (const [provider, model, ran] of [["codex", "codex/two", "codex/two-2026-12"], ["google", "gemini/gemini-4-neon-low", "gemini/gemini-4-neon-low-001"]]) {
    const log = memoryLog();
    await boot(log).spawn(model);
    assert.deepEqual([log.lines()[0].model, log.lines()[0].requested], [ran, model]);
    const mcp = boot(log);
    await mcp.resume();
    assert.deepEqual(mcp.ran(), [{ kind: "resume", provider, model }]);
  }
});

test("AC1: an explicit model change lasts across the next restart (review 1 F2)", async () => {
  for (const start of [{ requested: "claude/haiku" }, {}]) {
    const log = memoryLog("claude", start);
    const changed = boot(log);
    await changed.resume("c1", "claude/opus");
    assert.equal(changed.ran()[0].model, "claude/opus");
    const mcp = boot(log);
    await mcp.resume();
    assert.deepEqual(mcp.ran(), [{ kind: "resume", provider: "claude", model: "claude/opus" }]);
  }
});

test("AC1 negative: resolved release absent from alias catalog -> no blind replay of release ID", async () => {
  const log = memoryLog("claude", {});
  const mcp = boot(log);
  const out = await mcp.resume();
  assert.deepEqual([out.status, out.failure?.reason, out.switchHint, mcp.ran().length], ["failed", "model-unavailable", undefined, 0]);
  assert.match(out.failure?.raw ?? "", /claude-haiku-5-5[\s\S]*claude\/haiku[\s\S]*Nothing was started/);
  assert.equal(log.lines().at(-1)?.reason, "model-unavailable");
  assert.equal((await mcp.resume("c1", "claude/haiku")).status, "finished", "the named alias is the recovery");
});

test("AC1 negative: two starts under one id with different models identify nobody, also on older lines (review 1 F3)", async () => {
  for (const field of ["requested", "model"]) {
    const mcp = boot(memoryLog("claude", { [field]: "claude/haiku" }, { [field]: "claude/opus" }));
    assert.equal((await mcp.resume()).failure?.reason, "unknown-session", field);
    assert.equal(mcp.calls.length, 0);
  }
});

test("AC1 negative: no logged model -> no default model; the start line's model comes before an older follow-up's (review 1 F3)", async () => {
  // The cap of a route is used up: it must not answer for a child whose model nobody knows (review 2 F9).
  const CAPPED = "| Family | Route | Cap | Since | By |\n|---|---|---|---|---|\n| Gemini | google | 5 | 2026-12-22 | the user |\n";
  const spent = spawn.toLine({ time: NOW.toISOString(), host: "mcp", persona: "nyx", runId: "p9@1", model: "x", provider: "google", route: "google", task: "t", status: "finished", chargedUsd: 5 });
  for (const provider of ["google", "codex"]) {
    for (const line of [{ model: "n/a" }, { model: " " }, { model: "\t", requested: "" }, { model: "n/a", requested: " " }]) {
      const log = memoryLog(provider, line);
      log.append("google", "2026-12", spent);
      const mcp = boot(log, usage(40), CAPPED);
      const out = await mcp.resume();
      assert.deepEqual([out.failure?.reason, out.provider, out.switchHint, mcp.calls.length], ["model-unavailable", provider, undefined, 0], `${provider} ${JSON.stringify(line)}`);
    }
  }
  const mcp = boot(memoryLog("codex", { model: "codex/one", first: undefined }, { model: "codex/two" }));
  await mcp.resume();
  assert.equal(mcp.ran()[0].model, "codex/two");
});

test("AC1 negative: another persona's or an earlier line does not change the model (review 2 F8)", async () => {
  const start = { requested: "claude/haiku" };
  const later = (l: Line): Line => ({ runId: "c1@2", mode: "plan", first: undefined, requested: "claude/opus", ...l });
  // The older start names no request: only the start's place keeps the earlier line out (review 3 F11).
  for (const lines of [[start, later({ persona: "critic" })], [later({}), start], [later({}), { model: "claude/haiku" }]]) {
    const log = memoryLog("claude", ...lines);
    const mcp = boot(log);
    const out = await mcp.resume();
    assert.deepEqual([out.persona, out.mode, mcp.ran()], ["engineer", "agent", [{ kind: "resume", provider: "claude", model: "claude/haiku" }]]);
  }
  const mcp = boot(memoryLog("claude", start, later({})));
  await mcp.resume();
  assert.equal(mcp.ran()[0].model, "claude/opus", "control: the child's own later request counts");
});

test("AC2: known child without memory record -> route from durable origin", async () => {
  const mcp = boot(memoryLog("codex", { model: "codex/one", requested: "codex/one" }));
  assert.equal((await mcp.resume()).status, "finished");
  assert.deepEqual([...new Set(mcp.calls.map((c) => c.provider))], ["codex"], "no other provider is asked");
  assert.deepEqual(mcp.ran(), [{ kind: "resume", provider: "codex", model: "codex/one" }]);
});

test("AC2 negative: unrecognized ID without origin -> zero provider calls and recovery reason, whatever the budget", async () => {
  for (const [model, snapshot] of [[undefined, usage(40)], ["claude/haiku", usage(95)], ["claude/haiku", "broken"]] as const) {
    const log = memoryLog();
    const mcp = boot(log, snapshot);
    const out = await mcp.resume("ghost", model);
    assert.deepEqual([out.status, out.failure?.reason, mcp.calls.length, log.lines().length], ["failed", "unknown-session", 0, 1]);
    assert.match(out.failure?.raw ?? "", /spawn_agent/);
  }
  const CAPPED = "| Family | Route | Cap | Since | By |\n|---|---|---|---|---|\n| GPT | codex | 5 | 2026-12-22 | the user |\n";
  const mcp = boot(memoryLog("codex", { model: "codex/one", route: "codex", chargedUsd: 5 }), usage(40), CAPPED);
  assert.equal((await mcp.resume()).failure?.reason, "cap-reached", "control: the cap holds a known child");
  assert.equal((await mcp.resume("ghost", "codex/one")).failure?.reason, "unknown-session");
  assert.equal(mcp.calls.length, 0);
});

test("AC3: 90 percent usage -> one refusal with retry condition", async () => {
  for (const run of ["spawn", "resume"] as const) {
    const log = memoryLog("claude", { requested: "claude/haiku" });
    const mcp = boot(log, usage(90));
    const out = run === "spawn" ? await mcp.spawn("claude/haiku") : await mcp.resume();
    assert.deepEqual([out.status, out.failure?.reason, out.failure?.resetAt, out.persona, mcp.calls.length], ["failed", "budget-reached", RESET, "engineer", 0], run);
    assert.match(out.failure?.raw ?? "", /90% \(limit 90%\)[\s\S]*Retry after the weekly reset \(2026-12-24/);
    assert.equal(mcp.rows.length, 1);
    assert.match(mcp.rows[0], /\| claude \|.*\| engineer \|.*failed \(budget-reached\), charged n\/a/);
    assert.deepEqual(log.lines().slice(1).map((l) => [l.reason, l.first]), [["budget-reached", undefined]], "a refused spawn starts no child");
  }
  assert.equal((await boot(memoryLog(), usage(89)).spawn("claude/haiku")).status, "finished");
  assert.equal((await boot(memoryLog(), usage(95)).spawn("codex/one")).status, "finished", "other families are not held");
});

test("AC3 negative: stale snapshot -> no child started and no unclassified throw", async () => {
  // Missing, stale, broken, blank or negative percent, dated ahead (review 1 F4).
  for (const snapshot of [null, usage(10, 601), "broken", "", usage(""), usage(" "), usage(-1), usage(null), usage(10, -3600)]) {
    for (const run of ["spawn", "resume"] as const) {
      const log = memoryLog("claude", { requested: "claude/haiku" });
      const mcp = boot(log, snapshot);
      const out = run === "spawn" ? await mcp.spawn("claude/haiku") : await mcp.resume();
      assert.deepEqual([out.status, out.failure?.reason, out.failure?.resetAt, mcp.calls.length, log.lines().length, mcp.rows.length], ["failed", "usage-unreadable", undefined, 0, 2, 1], `${run} ${snapshot}`);
      assert.match(out.failure?.raw ?? "", /Retry when the snapshot is at most 10 minutes old/);
    }
  }
  assert.equal((await boot(memoryLog(), usage(0, -1)).spawn("claude/haiku")).status, "finished", "0 percent and a second of skew are fine");
  const noReset = spawn.claudeRefusal(spawn.parseUsage(JSON.stringify({ at: SECONDS, rate_limits: { seven_day: { used_percentage: 95, resets_at: 1e300 } } }), SECONDS), { userName: "u", knowledge: "k" });
  assert.deepEqual([noReset?.reason, noReset?.resetAt], ["budget-reached", undefined], "an unusable reset time is left out");
});

test("AC3 negative: a blank model does not slip a Claude child on record past the budget, and it is refused as itself (review 1 F1, F5)", async () => {
  let snapshot = usage(40);
  for (const blank of ["", " ", "\t"]) {
    const log = memoryLog("claude", { requested: "claude/haiku" });
    const mcp = boot(log, usage(40), undefined, () => snapshot);
    snapshot = usage(40);
    await mcp.spawn("claude/opus", "critic");
    snapshot = usage(95);
    const [calls, lines, rows] = [mcp.calls.length, log.lines().length, mcp.rows.length];
    const out = await mcp.resume("c1", blank);
    assert.deepEqual([out.failure?.reason, out.persona, log.lines().at(-1)?.persona], ["budget-reached", "critic", "critic"]);
    assert.deepEqual([mcp.calls.length - calls, log.lines().length - lines, mcp.rows.length - rows], [0, 1, 1]);
    assert.match(mcp.rows.at(-1) ?? "", /\| critic \| go on \|.*budget-reached/);
  }
});
