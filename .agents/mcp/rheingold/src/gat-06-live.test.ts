/*
 * ---metadata---
 * type: test
 * @description: GAT-06 AC3 and AC4 through the real registrations of tools and rule: a repo without a check, a failed final check, a fix that fails, a second verdict without a pass and the user's acceptance with the kept results. Real git and real processes.
 * @depends: testkit/gate-live.test.ts, testkit/gate-checks.test.ts, testkit/gate-review.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-06b)
 */
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { node, REPOS } from "./testkit/gate-checks.test.ts";
import { live } from "./testkit/gate-live.test.ts";
import { FOUND } from "./testkit/gate-review.test.ts";
import { INPUT } from "./testkit/gate-tasks.test.ts";

test("AC3, AC4: the real registrations, from the plan over a failed final check to an acceptance", async () => {
  const flag = (root: string) => join(root, "fails");
  const t = await live({});
  try {
    const check = node(`if (require('node:fs').existsSync(${JSON.stringify(flag(t.w.root))})) { console.log('broken'); process.exit(1); } console.log('fine')`);
    let call = await t.connect();
    const ask = (persona: string, name: string, input: Record<string, unknown>) => call(persona, name, { revision: t.record().revision, ...input });
    const ok = async (persona: string, name: string, input: Record<string, unknown>) => {
      const out = await ask(persona, name, input);
      assert.equal(out.ok, true, JSON.stringify(out));
    };
    const heads = () => t.record().history.at(-1)!.review!.commits;
    assert.equal((await call("planner", "gate_open", { plan: INPUT.plan, repos: INPUT.repos, ui: false })).ok, true);
    assert.match(t.prompt("planner", "approve EDT-06"), /EDT-06 is approved/);
    await ok("engineer", "gate_request_transition", { to: "implementing" });
    t.work();
    assert.match((await ask("engineer", "gate_request_transition", { to: "review" })).reason ?? "", /names no usable check/);
    t.configure(Object.fromEntries(REPOS.map((repo) => [repo, check])));
    call = await t.connect();
    await ok("engineer", "gate_request_transition", { to: "review" });
    writeFileSync(flag(t.w.root), "");
    assert.equal((await ask("critic", "gate_submit_review", { verdict: "pass", commits: heads(), findings: [], rulings: [] })).code, "check-failed");
    await ok("critic", "gate_submit_review", { verdict: "revise", commits: heads(), findings: [FOUND], rulings: [] });
    const fixed = t.work();
    await ok("engineer", "gate_submit_fix", { fixes: [{ id: "CR-1", commit: fixed }] });
    assert.equal(existsSync(flag(t.w.root)), true);
    assert.equal((await ask("engineer", "gate_request_transition", { to: "review" })).code, "check-failed");
    rmSync(flag(t.w.root));
    await ok("engineer", "gate_request_transition", { to: "review" });
    writeFileSync(flag(t.w.root), "");
    assert.equal((await ask("critic", "gate_submit_review", { verdict: "pass", commits: heads(), findings: [], rulings: [{ id: "CR-1", state: "verified" }] })).code, "check-failed");
    await ok("critic", "gate_submit_review", { verdict: "revise", commits: heads(), findings: [], rulings: [{ id: "CR-1", state: "open", evidence: "e" }] });
    const { escalated, report } = (await ask("planner", "gate_status", {})) as unknown as { escalated: boolean; report: { checks: Array<{ status: string }> } };
    assert.deepEqual([escalated, report.checks.map((c) => c.status)], [true, ["failed", "passed"]]);
    assert.match(t.prompt("planner", "accept EDT-06"), /exception the user accepted.*Checks: repos\/app failed, repos\/lib passed/);
    assert.deepEqual([t.record().gate, t.record().history.at(-1)?.review?.checks?.map((c) => c.output)], ["done", ["broken", "fine"]]);
  } finally {
    t.close();
  }
});
