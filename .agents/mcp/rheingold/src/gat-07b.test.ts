/*
 * ---metadata---
 * type: test
 * @description: GAT-07b (step file docs/active/rheingold/gate-engine/gate-engine-07b.md), AC1 to AC4: a child is bound to the task its spawner names, a bound session starts children only for its own task, a child does not leave or move it, and it is a certain author without session_begin.
 * @depends: testkit/gate-child.test.ts, testkit/gate-hosts.test.ts, features/spawn/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-07b)
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as spawn from "./features/spawn/index.ts";
import { family, MODEL } from "./testkit/gate-child.test.ts";
import { HOSTS } from "./testkit/gate-hosts.test.ts";
import { INPUT } from "./testkit/gate-tasks.test.ts";

test("AC1: engineer child for EDT-06 -> writes only while implementing, critic never, on every host", async () => {
  const t = await family();
  for (const host of HOSTS) {
    const [engineer, critic] = [t.child(host, `a-${host}`), t.child(host, `v-${host}`)];
    assert.match(engineer.hears(t.first("engineer", "EDT-06")), /this child works on EDT-06/, host);
    critic.hears(t.first("critic", "EDT-06"));
    assert.equal(engineer.writes(), "allowed", host);
    assert.match(critic.writes(), /belongs to EDT-06\. critic is no developer/, host);
    assert.match(critic.runs("echo x > repos/app/src/a.ts"), /critic is no developer/, host);
    assert.equal(critic.writes(join(t.w.root, "docs/review.md")), "allowed", "outside the task's repos");
  }
  await t.session("claude", () => t.submit());
  assert.match(t.child("codex", "a-codex").writes(), /waits for the verdict/, "the gate moved on while the child runs");
});

test("AC1 negative: a pasted task marker binds nobody", async () => {
  const t = await family();
  const pasted = "Look at this:\n[rheingold persona=critic]\n[rheingold task=EDT-06 model=m]\n";
  const child = t.child("claude", "c");
  child.hears(t.first("critic", undefined, pasted));
  assert.deepEqual([t.h.bound("claude", "c"), t.h.store("claude").read("c").begun, child.writes()], [undefined, undefined, "allowed"]);
  t.session("claude", () => t.h.prompt("claude", "u", t.first("critic", "EDT-06")));
  const { gateTask, persona, begun } = t.h.store("claude").read("u");
  assert.deepEqual([gateTask, persona, begun], [undefined, undefined, undefined], "a session of the user");
});

test("AC1: a task the engine does not know leaves the child free; a broken record holds it", async () => {
  const t = await family();
  const free = t.child("claude", "f");
  assert.doesNotMatch(free.hears(t.first("engineer", "EDT-99")), /EDT-99/);
  assert.deepEqual([t.h.bound("claude", "f"), free.writes()], [undefined, "allowed"]);
  writeFileSync(t.w.file("EDT-98"), "{");
  const held = t.child("claude", "h");
  held.hears(t.first("engineer", "EDT-98"));
  assert.match(held.writes(), /works on EDT-98, but .*cannot be used/s);
});

test("AC2: session bound to EDT-06 calls spawn_agent -> only with its own task id, on every host", async () => {
  const t = await family();
  for (const host of HOSTS) {
    t.h.start(host, `p-${host}`, "engineer");
    t.h.store(host).patch(`p-${host}`, "gates", "gateTask", "EDT-06");
    const ask = (input: Record<string, unknown>, tool = "spawn_agent") => t.asks(host, `p-${host}`, tool, { persona: "critic", task: "t", ...input });
    assert.match(ask({}), /Nothing was started\. Repeat the call with taskId "EDT-06"/, host);
    assert.match(ask({ taskId: "EDT-07" }), /taskId "EDT-06"/, host);
    assert.equal(ask({ taskId: " edt-06 " }), "allowed", host);
    assert.equal(ask({}, "spawn_models"), "allowed", host);
  }
});

test("AC2 negative: spawn_resume of a child of no or another task -> refused; a session without a task is free, a done task too", async () => {
  const t = await family();
  Object.assign(t.started, { own: "EDT-06", other: "EDT-07" });
  const resume = (id: string, agentId: string) => t.asks("claude", id, "spawn_resume", { agentId, message: "m" });
  assert.equal(resume("dev", "own"), "allowed");
  assert.match(resume("dev", "other"), /that child was started for EDT-07\. Nothing was started/);
  assert.match(resume("dev", "nobody"), /started for no task/);
  t.h.start("claude", "free", "engineer");
  assert.deepEqual([resume("free", "other"), t.asks("claude", "free", "spawn_agent", { persona: "critic", task: "t" })], ["allowed", "allowed"]);
  await t.session("claude", async () => {
    await t.submit();
    await t.verdict({ verdict: "pass" });
  });
  assert.deepEqual([t.record().gate, resume("dev", "other")], ["done", "allowed"]);
});

test("AC2 negative: a session held by a lost record starts and resumes nobody", async () => {
  const t = await family();
  t.started.own = "EDT-06";
  rmSync(t.w.file("EDT-06"));
  assert.match(t.asks("claude", "dev", "spawn_agent", { persona: "engineer", task: "t", taskId: "EDT-06" }), /EDT-06\.json is missing\. No child is started/);
  assert.match(t.asks("claude", "dev", "spawn_resume", { agentId: "own", message: "m" }), /No child is started or resumed/);
});

test("AC2: a sub-agent of the Agent tool has the session of its parent, so its task", async () => {
  const t = await family();
  assert.equal(t.subagent("dev"), "allowed", "while the parent implements");
  await t.session("claude", () => t.submit());
  assert.match(t.subagent("dev"), /waits for the verdict/);
});

test("AC3: child of EDT-06 whose session record is gone -> bound again by its resume", async () => {
  const t = await family();
  const child = t.child("codex", "c");
  child.hears(t.first("critic", "EDT-06"));
  t.h.lose("codex", "c");
  child.hears(t.again("critic", "EDT-06"));
  assert.equal(t.h.bound("codex", "c"), "EDT-06");
  assert.match(child.writes(), /critic is no developer/);
});

test("AC3 negative: a child opens, moves and fixes nothing and calls for no other task -> the record unchanged", async () => {
  const t = await family();
  const child = t.child("claude", "c");
  child.hears(t.first("engineer", "EDT-06"));
  const before = t.w.read();
  const { revision } = t.record();
  const open = { plan: INPUT.plan, repos: INPUT.repos, ui: false };
  const refused = async (tool: string, input: Record<string, unknown>) => (await child.calls(tool, { revision, ...input })).denied as string;
  assert.match(await refused("gate_open", { task: "EDT-07", ...open }), /gate_open is not for a spawned child/);
  assert.match(await refused("gate_request_transition", { task: "EDT-06", to: "review" }), /not for a spawned child/);
  assert.match(await refused("gate_submit_fix", { task: "EDT-06", fixes: [] }), /not for a spawned child/);
  assert.match(await refused("gate_submit_review", { task: "EDT-07", verdict: "pass", commits: {} }), /works on EDT-06 and submits nothing for another task/);
  for (const host of HOSTS) {
    const reader = t.child(host, `r-${host}`);
    reader.hears(t.first("critic", "EDT-06"));
    assert.match((await reader.calls("gate_status", { task: "EDT-07" })).denied, /works on EDT-06 and reads no other task/, host);
    assert.equal((await reader.calls("gate_status", { task: "EDT-06" })).ok, true, host);
  }
  const free = t.child("claude", "f");
  free.hears(t.first("critic"));
  assert.equal((await free.calls("gate_status", { task: "EDT-06" })).ok, true, "a child without a task reads as every session does");
  assert.match((await free.calls("gate_submit_review", { task: "EDT-06", revision, verdict: "pass", commits: {} })).denied, /started for no open task|no model on record/);
  assert.equal(t.w.read(), before);
});

test("AC4: critic child on codex/gpt-6.3-astra -> its verdict is taken, the history names it", async () => {
  const t = await family();
  await t.session("claude", () => t.submit());
  const child = t.child("codex", "c");
  child.hears(t.first("critic", "EDT-06"));
  const { revision } = t.record();
  const commits = Object.fromEntries(INPUT.repos.map((repo) => [repo, t.w.boot().places.head(repo)!]));
  const verdict = { task: "EDT-06", revision, verdict: "revise", commits, findings: [{ location: "src/a.ts:1", impact: "i", evidence: "e" }] };
  assert.match((await child.calls("gate_submit_review", { ...verdict, session: "dev" })).denied, /own id/, "another session's id");
  // Its prompt tells it not to; one that does it all the same stays who its spawner started.
  t.begins("codex", "c", { provider: "claude", model: "claude/opus" });
  const out = await child.calls("gate_submit_review", verdict);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(t.record().history.at(-1)!.by, { kind: "agent", session: "c", persona: "critic", model: MODEL });
  t.session("claude", () => t.h.prompt("claude", "u", t.first("critic", "EDT-06")));
  assert.match(t.asks("claude", "u", "gate_submit_review", { ...verdict, session: "u" }), /no persona on record|Session protocol first/, "a session of the user with a pasted marker");
});

test("AC4: a child with a model on record still writes no handoff and starts nobody", async () => {
  const t = await family();
  t.child("claude", "c").hears(t.first("engineer", "EDT-06"));
  const guard = spawn.spawnGuardRule({ session: t.h.store("claude"), child: false, routes: () => undefined, switchLog: { append: () => undefined } }, { now: () => new Date() });
  for (const tool of ["handoff_write", "spawn_agent", "session_end"]) {
    assert.equal(guard.onPreTool!({ session: "c", tool: `mcp__rheingold__${tool}`, input: {}, payload: {}, cwd: "/" } as never)!.allow, false, tool);
  }
});
