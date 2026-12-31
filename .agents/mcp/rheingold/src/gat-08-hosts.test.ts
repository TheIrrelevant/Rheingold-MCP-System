/*
 * ---metadata---
 * type: test
 * @description: GAT-08a, AC3: work without a task stays free on all four hosts while another session has a task in the same repo, and each registration of the gate engine can be taken out and put back in the middle of a review.
 * @layer: test
 * @depends: testkit/gate-rehearsal.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GAT-08a)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answered, HOSTS, PASS, play, reviewed } from "./testkit/gate-rehearsal.test.ts";

for (const host of HOSTS) {
  test(`AC3: unbound work stays free, and the engine can be taken out and put back (${host})`, () => play(host, false, async (t) => {
    t.start("guest", "engineer");
    const free = () => assert.deepEqual([t.write("guest"), t.write("guest", "docs/a.md"), t.push("guest")], [undefined, undefined, undefined]);
    free();
    await reviewed(t);
    free();
    await answered(t);
    const [kept, bound] = [t.w.read(), /EDT-06/];
    assert.match(t.write("engineer") ?? "", bound);
    t.parts({ hook: true, tools: false });
    await t.connect();
    assert.equal((await t.call("critic", "gate_status")).code, "no-such-tool");
    assert.match(t.write("engineer") ?? "", bound, "the rule holds without the tools");
    t.parts({ hook: false, tools: true });
    await t.connect();
    assert.match((await t.call("critic", "gate_submit_review", { revision: t.record().revision, commits: t.heads(), ...PASS })).reason ?? "", /no hook has seen/);
    t.parts({ hook: false, tools: false });
    await t.connect();
    assert.deepEqual([t.write("engineer"), t.push("engineer")], [undefined, undefined], "the old flow");
    free();
    assert.equal(t.w.read(), kept);
    t.parts({ hook: true, tools: true });
    await t.connect();
    assert.match(t.write("engineer") ?? "", bound, "back with its task");
    await t.verdict(PASS);
    assert.equal(t.record().gate, "done");
  }));
}
