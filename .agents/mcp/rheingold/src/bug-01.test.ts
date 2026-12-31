/*
 * ---metadata---
 * type: test
 * @description: BUG-01 through the real registrations: a gate answers a move with yes or no in a few lines, after a no with place and reason of each open finding, and never sends the record back; the status tells whole what is open and the rest in short; a failed check names what failed and where. The record keeps everything.
 * @layer: test
 * @depends: kernel/failing.ts, infra/index.ts, testkit/gate-live.test.ts, testkit/gate-checks.test.ts, testkit/gate-review.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: yes or no, place and reason
 */
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createRunCommand } from "./infra/index.ts";
import { failing } from "./kernel/index.ts";
import { node, REPOS } from "./testkit/gate-checks.test.ts";
import { live } from "./testkit/gate-live.test.ts";
import { INPUT } from "./testkit/gate-tasks.test.ts";

const NOISE = Array.from({ length: 900 }, (_, i) => `ok ${i + 1} - AC1: an error is refused`).join("\n");
const FAILED = ["not ok 7 - AC2: an empty list", "  location: '/w/src/list.test.ts:12:1'", "  error: 'length of undefined'", "    at first (/w/src/list.ts:34:9)", "    at node:internal/test:1:1"].join("\n");
const OUTPUT = `${NOISE}\n${FAILED}\n${NOISE}\n# fail 1`;
const FOUND = { location: "src/list.ts:30-50", impact: "an empty list crashes", evidence: "E".repeat(3000) };

test("BUG-01: a move is answered with yes or no, a no with place and reason; the status is short", async () => {
  const t = await live({});
  const flag = join(t.w.root, "fails");
  writeFileSync(join(t.w.root, "out.txt"), OUTPUT);
  const check = node(`const fs = require('node:fs'); console.log(fs.readFileSync(${JSON.stringify(join(t.w.root, "out.txt"))}, 'utf8')); process.exit(fs.existsSync(${JSON.stringify(flag)}) ? 1 : 0)`);
  t.configure(Object.fromEntries(REPOS.map((repo) => [repo, check])));
  const call = await t.connect();
  const ask = async (persona: string, name: string, input: Record<string, unknown>) => {
    const out = await call(persona, name, { revision: t.record().revision, ...input });
    assert.ok(name === "gate_status" || JSON.stringify(out).length < 2500, `${name}: ${JSON.stringify(out).length} characters`);
    return out as Record<string, unknown> & { ok: boolean };
  };
  const commits = () => t.record().history.at(-1)!.review!.commits;
  assert.equal((await call("planner", "gate_open", { plan: INPUT.plan, repos: INPUT.repos, ui: false })).answer, "yes: EDT-06 is planned");
  t.prompt("planner", "approve EDT-06");
  assert.equal((await ask("engineer", "gate_request_transition", { to: "implementing" })).answer, "yes: EDT-06 is implementing");
  t.work();
  // A failed check: what failed and where, not the passed tests around it.
  writeFileSync(flag, "");
  const failed = await ask("engineer", "gate_request_transition", { to: "review" });
  assert.equal(failed.code, "check-failed");
  for (const line of ["not ok 7 - AC2: an empty list", "/w/src/list.test.ts:12:1", "length of undefined", "/w/src/list.ts:34:9"]) assert.ok(String(failed.reason).includes(line), line);
  rmSync(flag);
  assert.deepEqual(await ask("engineer", "gate_request_transition", { to: "review" }), {
    ok: true, answer: "yes: the checks passed, EDT-06 waits for the verdict", record: { id: "EDT-06", gate: "review", revision: 4, round: 0 }, next: ["reviewer: pass", "reviewer: revise", "developer: resubmit"]
  });
  const no = await ask("critic", "gate_submit_review", { verdict: "revise", commits: commits(), findings: [FOUND], rulings: [] });
  const { location, impact } = FOUND;
  assert.deepEqual([no.answer, no.record], ["no: EDT-06 did not pass, 1 finding(s) open", { id: "EDT-06", gate: "review", revision: 5, round: 1, findings: [{ id: "CR-1", state: "open", location, impact }] }]);
  type Status = { task: { findings: unknown[]; history: Array<{ by: string; review?: { checks: Array<{ output: string }> } }> } };
  const status = async () => ((await ask("engineer", "gate_status", {})) as unknown as Status).task;
  assert.deepEqual((await status()).findings, [{ id: "CR-1", state: "open", round: 1, ...FOUND }], "whole while somebody has to act on it");
  await ask("engineer", "gate_submit_fix", { fixes: [{ id: "CR-1", commit: t.work() }] });
  await ask("engineer", "gate_request_transition", { to: "review" });
  assert.equal((await ask("critic", "gate_submit_review", { verdict: "pass", commits: commits(), findings: [], rulings: [{ id: "CR-1", state: "verified", evidence: "seen" }] })).answer, "yes: EDT-06 passed and is done");
  const done = await status();
  assert.deepEqual([done.findings, done.history.map((e) => e.review?.checks.map((c) => c.output)).filter(Boolean)], [[{ id: "CR-1", state: "verified", location, settled: 2 }], [["passed", "passed"]]]);
  const kept = t.record();
  assert.deepEqual([kept.findings[0].evidence, kept.findings[0].note, kept.history.at(-1)?.review?.checks?.[0].output.length], [FOUND.evidence, "seen", 8000]);
  assert.equal(existsSync(flag), false);
});

test("BUG-01: of a long failed output the lines that name the failure are kept, wherever they stand", async () => {
  const told = failing(OUTPUT, 1500);
  assert.ok(told.length <= 1500 && told.startsWith("not ok 7") && told.endsWith("# fail 1"), told);
  assert.doesNotMatch(told.split("\n...\n")[0], /^ok |node:internal/m);
  assert.equal(failing("short", 1500), "short");
  assert.ok(failing("x".repeat(5000), 1500).length <= 1500, "nothing to pick: the end");
  const big = `console.log(${JSON.stringify(FAILED)}); for (let i = 0; i < 5000; i += 1) console.log('ok ' + i + ' - fine'); process.exitCode = 1`;
  const { output } = await createRunCommand(dirname(process.execPath))([process.execPath, "-e", big], tmpdir(), 20_000);
  assert.ok(output.length <= 8000 && output.startsWith("not ok 7"), "far above the last 8000 characters");
});
