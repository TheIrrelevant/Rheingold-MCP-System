/*
 * ---metadata---
 * type: test
 * @description: GAT-05b, file tools: who may not write in the repos of a task and when (AC2), what happens when the plan is not the approved one (deviation 2), and the closed folder of the records (deviation 3).
 * @layer: test
 * @depends: testkit/gate-flow.test.ts, testkit/gate-hosts.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: a lead opens, root selects, with the user's permission (GRL-01)
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { task } from "./testkit/gate-flow.test.ts";
import { HOSTS, hosts } from "./testkit/gate-hosts.test.ts";
import { gitInit, INPUT, workspace } from "./testkit/gate-tasks.test.ts";

const reason = (verdict: { allow: boolean; reason?: string }) => (verdict.allow ? "allowed" : verdict.reason ?? "");
const OPEN = { task: INPUT.id, plan: INPUT.plan, repos: INPUT.repos, ui: false };

test("AC2: Critic source edit -> denied, once the verdict bound the session", async () => {
  const t = await task();
  await t.found();
  assert.match(reason(t.h.write("claude", "rev", t.file)), /repos\/app\/src\/a\.ts belongs to EDT-06\. critic is no developer/);
  assert.equal(reason(t.h.write("claude", "rev", join(t.w.root, "docs/review.md"))), "allowed", "outside the task's repos");
});

test("AC2: planned and approved-only task -> denied with the way on", async () => {
  const w = workspace();
  const h = hosts(w);
  h.start("claude", "lead", "planner");
  h.start("claude", "dev", "engineer");
  await h.call("claude", "lead", "gate_open", OPEN);
  assert.equal((await h.call("claude", "dev", "gate_open", OPEN)).created, false);
  const file = join(w.root, "repos/app/a.ts");
  assert.match(reason(h.write("claude", "dev", file)), /EDT-06 is planned.*approve EDT-06/s);
  h.prompt("claude", "dev", "approve EDT-06");
  assert.match(reason(h.write("claude", "dev", file)), /EDT-06 is approved, not implementing.*gate_request_transition/s);
});

test("AC2: while the verdict is awaited nobody writes, between the rounds the developer does, held nobody", async () => {
  const t = await task();
  const dev = () => reason(t.h.write("claude", "dev", t.file));
  await t.submit();
  assert.match(dev(), /waits for the verdict/);
  await t.verdict({ findings: [{ location: "src/a.ts:1", impact: "i", evidence: "e" }] });
  assert.equal(dev(), "allowed");
  await t.answer();
  assert.equal(dev(), "allowed", "answered, not submitted yet");
  await t.resubmit();
  assert.match(dev(), /waits for the verdict/);
  await t.verdict({ rulings: [{ id: "CR-1", state: "open", evidence: "still" }] });
  assert.match(dev(), /is held.*wait for their decision/s, "escalated");
  t.h.prompt("claude", "dev", "round EDT-06");
  assert.equal(dev(), "allowed", "one more round");
  await t.answer();
  await t.resubmit();
  await t.verdict({ verdict: "pass", rulings: [{ id: "CR-1", state: "verified" }] });
  assert.deepEqual([t.record().gate, dev(), reason(t.h.write("claude", "rev", t.file))], ["done", "allowed", "allowed"], "a done task limits nothing");
});

test("deviation 2: a plan changed after the start stops the writes, and nothing is moved by the hook", async () => {
  const t = await task();
  const before = t.w.read();
  appendFileSync(join(t.w.root, INPUT.plan), "more\n");
  assert.match(reason(t.h.write("claude", "dev", t.file)), /docs\/plan\.md is not the plan the user approved.*approve EDT-06/s);
  assert.equal(t.w.read(), before);
  writeFileSync(join(t.w.root, INPUT.plan), "# plan\n");
  assert.equal(reason(t.h.write("claude", "dev", t.file)), "allowed");
});

test("deviation 3: no session writes the records of the engine, on any host", () => {
  const w = workspace();
  const h = hosts(w);
  mkdirSync(join(w.root, ".agents"), { recursive: true });
  symlinkSync(join(w.root, ".agents"), join(w.root, "link"));
  for (const host of HOSTS) {
    h.start(host, "free", "engineer");
    for (const path of [".agents/gates/EDT-06.json", ".agents/GATES/new.json", "docs/../.agents/gates/x/y", "link/gates/EDT-06.json"]) {
      assert.match(reason(h.write(host, "free", join(w.root, "docs").replace(/docs$/, path))), /only the engine writes there/, `${host} ${path}`);
    }
    assert.equal(reason(h.write(host, "free", join(w.root, ".agents/gates-notes.md"))), "allowed", host);
  }
  assert.deepEqual(h.errors, []);
});

test("AC3: a path is judged by the repository it really lies in", async () => {
  const t = await task();
  await t.submit();
  const write = (path: string) => reason(t.h.write("claude", "dev", join(t.w.root, path)));
  symlinkSync(join(t.w.root, "repos/app"), join(t.w.root, "docs/linked"));
  gitInit(join(t.w.root, "repos/app/vendor/other"));
  for (const path of ["docs/linked/src/a.ts", "REPOS/App/src/a.ts", "repos/app/new/deep/a.ts"]) assert.match(write(path), /waits for the verdict/, path);
  for (const path of ["repos/app/vendor/other/a.ts", "repos/apple/a.ts", "docs/a.md"]) assert.equal(write(path), "allowed", path);
});

test("decision 12: a write that cannot be judged is refused for a bound session, reported for a free one", async () => {
  const t = await task();
  const boom = (): never => { throw new Error("boom"); };
  const places = { ...t.w.boot().places, spot: boom };
  const h = hosts(t.w, { places });
  h.start("claude", "free", "engineer");
  h.start("claude", "dev", "engineer");
  h.store("claude").patch("dev", "gates", "gateTask", "EDT-06");
  assert.match(reason(h.write("claude", "dev", t.file)), /could not be checked against EDT-06 \(boom\)/);
  assert.deepEqual([reason(h.write("claude", "free", t.file)), h.errors.length], ["allowed", 1]);
  assert.match(reason(t.h.tool("claude", "dev", "NotebookEdit", { notebook_path: join(t.w.root, "docs/x.ipynb") })), /allowed/);
  assert.match(reason(t.h.tool("claude", "dev", "Write", {})), /names no file/);
});
