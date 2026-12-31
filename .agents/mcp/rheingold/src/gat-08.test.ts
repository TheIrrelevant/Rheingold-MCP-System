/*
 * ---metadata---
 * type: test
 * @description: GAT-08a: rehearsal of whole tasks on the real registrations (AC2: with and without a user interface, a held task) and on all four hosts (AC3: a restart in the middle of a review).
 * @layer: test
 * @depends: testkit/gate-rehearsal.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: every refusal with its reason, the hold and the restart by values of their own (GAT-08a review 1)
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { answered, FOUND, HOSTS, PASS, play, reviewed, type Play } from "./testkit/gate-rehearsal.test.ts";
import { processes } from "./testkit/gate-tasks.test.ts";

const events = (t: Play) => t.record().history.map((e) => e.event);

test("AC2: UI approval, fix, verification and final check -> done", () => play("claude", true, async (t) => {
  assert.equal((await t.open()).ok, true);
  assert.match(t.prompt("planner", "approve EDT-06"), /EDT-06 was not approved/, "no approval before the evidence");
  assert.equal(t.record().gate, "planned");
  await t.ux();
  assert.deepEqual([t.record().gate, t.record().history.at(-1)?.ux?.claims.map((c) => c.status)], ["ux", ["verified", "verified", "assumption"]]);
  // A developer who only selects the task is held by its rules from then on.
  assert.equal((await t.call("engineer", "gate_open", { plan: "docs/plan.md", repos: ["repos/lib", "repos/app"], ui: true })).ok, true);
  assert.match(t.write("engineer") ?? "", /EDT-06/, "no edit before the approval");
  assert.match(t.prompt("planner", "approve EDT-06"), /EDT-06 is approved/);
  await t.ok("engineer", "gate_request_transition", { to: "implementing" });
  assert.equal(t.write("engineer"), undefined);
  t.work();
  await t.submit();
  assert.match(t.write("engineer") ?? "", /EDT-06/, "the submitted work waits for the verdict");
  await t.look();
  await t.verdict({ verdict: "revise", findings: [FOUND] });
  assert.equal(t.write("engineer"), undefined, "a finding is open");
  assert.match(t.write("critic") ?? "", /EDT-06/, "a reviewer writes no source");
  assert.match(t.push("engineer") ?? "", /EDT-06/, "no push before done");
  await answered(t);
  await t.look();
  writeFileSync(t.broken, "");
  assert.equal((await t.call("critic", "gate_submit_review", { revision: t.record().revision, commits: t.heads(), ...PASS })).code, "check-failed");
  assert.equal(t.record().gate, "review", "a pass over a failed final check is none");
  rmSync(t.broken);
  // A failure is told once; the same call checks again, on the same commits and in the same round.
  await t.verdict(PASS);
  assert.deepEqual([t.record().gate, t.record().findings.map((f) => [f.state, f.settled])], ["done", [["verified", 2]]]);
  assert.deepEqual(t.record().history.at(-1)?.review?.checks?.map((c) => [c.commit, c.status]).sort(), Object.values(t.heads()).map((at) => [at, "passed"]).sort());
  assert.equal(t.push("engineer"), undefined, "done work is pushed");
}));

test("AC2: the same path without a user interface needs no evidence -> done", () => play("codex", false, async (t) => {
  await reviewed(t);
  await answered(t);
  await t.verdict(PASS);
  assert.deepEqual([t.record().gate, events(t)], ["done", ["open", "approve", "start", "submit", "revise", "fix", "resubmit", "pass"]]);
}));

/** Two verdicts without a pass. */
const hold = async (t: Play, ui: boolean) => {
  await reviewed(t, ui);
  await answered(t);
  if (ui) await t.look();
  await t.verdict({ verdict: "revise", rulings: [{ id: "CR-1", state: "open", evidence: "it still fails" }] });
};

test("AC2 negative: second fail -> held until a targeted decision of the user", () => play("claude", true, async (t) => {
  await hold(t, true);
  const held = t.w.read();
  const status = await t.call("engineer", "gate_status");
  assert.deepEqual([status.escalated, (status.report as { verdicts: unknown[] }).verdicts.length], [true, 2]);
  // On the reviewed commits, so that only the words decide (review 1 F1).
  for (const words of ["ok, go on", "accept", "round 2", "accept EDT-07", "do not accept EDT-06", "accept EDT-06 when the check is green"]) t.prompt("planner", words);
  assert.equal(t.w.read(), held, "no words but the right ones");
  const { revision } = t.record();
  const refused = async (name: string, tool: string, input: object) => assert.equal((await t.call(name, tool, { revision, ...input })).code, "illegal-move", `${name} ${tool}`);
  await refused("critic", "gate_submit_review", { commits: t.heads(), ...PASS });
  await refused("engineer", "gate_request_transition", { to: "review" });
  await refused("engineer", "gate_submit_fix", { fixes: [{ id: "CR-1", commit: t.heads()["repos/app"] }] });
  assert.match(t.write("engineer") ?? "", /EDT-06 is held/);
  assert.match(t.push("engineer") ?? "", /EDT-06/);
  assert.equal(t.w.read(), held);
  assert.match(t.prompt("planner", "round EDT-06"), /exactly one more review round/);
  assert.equal(t.write("engineer"), undefined, "the finding can be fixed again");
  await answered(t);
  await t.look();
  await t.verdict(PASS);
  assert.equal(t.record().gate, "done");
}));

test("AC2: a held task the user accepts -> done as an exception", () => play("cursor", false, async (t) => {
  await hold(t, false);
  assert.match(t.prompt("planner", "accept EDT-06"), /done as an exception/);
  assert.deepEqual([t.record().gate, events(t).at(-1)], ["done", "accept"]);
}));

for (const host of HOSTS) {
  test(`AC3: restart mid-review -> same findings and round (${host})`, () => play(host, false, async (t) => {
    await reviewed(t);
    const kept = t.w.read();
    const look = async () => {
      const { ok, task, review } = (await t.call("engineer", "gate_status")) as unknown as { ok: boolean; task: { gate: string; round: number; findings: object[] }; review: { phase: string } };
      assert.deepEqual([ok, task.gate, task.round, review.phase, task.findings], [true, "review", 1, "fix", [{ id: "CR-1", ...FOUND, state: "open", round: 1 }]]);
    };
    await look();
    t.forget();
    await t.connect();
    t.start("engineer", "engineer", true);
    await look();
    assert.match(t.write("engineer") ?? "", /works on EDT-06 again/, "told once");
    assert.match(t.push("engineer") ?? "", /EDT-06/, "bound again before any gate call (review 1 F4)");
    assert.equal(t.write("engineer"), undefined, "the finding is there to fix");
    assert.equal(t.w.read(), kept);
    // The first reviewer is gone for good; another session of critic takes the second round.
    t.start("critic");
    await answered(t);
    await t.verdict(PASS);
    assert.deepEqual([t.record().gate, t.record().findings.map((f) => [f.id, f.round])], ["done", [["CR-1", 1]]]);
    assert.equal(events(t).filter((e) => e === "revise" || e === "pass").length, 2, "two rounds, none lost or added");
  }));
}

test("AC3: restart mid-review -> another process reads the same findings and round (review 1 F7)", () => play("claude", false, async (t) => {
  await reviewed(t);
  const [line] = await processes(t.w, 1, `const { task, review } = gates.taskStatus(deps, "EDT-06"); console.log(JSON.stringify([task.gate, task.round, review.phase, task.findings.map((f) => [f.id, f.state])]));`);
  assert.equal(line, JSON.stringify(["review", 1, "fix", [["CR-1", "open"]]]));
}));
