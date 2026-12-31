/*
 * ---metadata---
 * type: test
 * @description: BUG-02 through the real registrations: a server that is up takes the checks of the config as they are at each call, and a config that cannot be read names none.
 * @layer: test
 * @depends: testkit/gate-live.test.ts, testkit/gate-checks.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (BUG-02)
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { node, REPOS } from "./testkit/gate-checks.test.ts";
import { live } from "./testkit/gate-live.test.ts";
import { INPUT } from "./testkit/gate-tasks.test.ts";

test("BUG-02: a check added to the config counts without a restart, one in a broken config does not", async () => {
  const t = await live({});
  /** The one server of this test, started while the config names no check. */
  const call = await t.connect();
  const submit = () => call("engineer", "gate_request_transition", { to: "review", revision: t.record().revision });
  await call("planner", "gate_open", { plan: INPUT.plan, repos: INPUT.repos, ui: false });
  t.prompt("planner", "approve EDT-06");
  await call("engineer", "gate_request_transition", { to: "implementing", revision: t.record().revision });
  t.work();
  assert.match((await submit()).reason ?? "", /names no usable check.*command is a list of words/);
  const good = Object.fromEntries(REPOS.map((repo) => [repo, node("console.log('fine')")]));
  t.configure(good);
  writeFileSync(join(t.w.root, "rheingold.config.json"), "{ not json");
  const broken = await call("engineer", "gate_request_transition", { to: "review", revision: t.record().revision });
  assert.equal(broken.ok, false);
  assert.equal(t.record().gate, "implementing");
  t.configure(good);
  const out = await submit();
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(t.record().history.at(-1)?.review?.checks?.map((one) => one.output), ["fine", "fine"]);
});
