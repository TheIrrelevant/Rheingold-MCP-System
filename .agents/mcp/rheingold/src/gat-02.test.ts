/*
 * ---metadata---
 * type: test
 * @description: GAT-02 acceptance tests (ADR 0022 decisions 2, 3, 6), on real files, git repositories and processes in temp folders. AC1: one record per task id, opened by a planner and selected by a developer, canonical plan and repos, refusals write nothing. AC2: a record survives a restart with its allowed actions; of concurrent changes on one revision exactly one lands. AC3: only the user's own message approves, for the plan bytes as they are. AC4: a developer starts on the approved plan and the current commits; a changed plan loses its approval. AC5: the tools through one registration. More cases: gat-02-records.test.ts, gat-02-requests.test.ts.
 * @depends: features/gates/index.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: planner opens the UI task, with the user's permission (GRL-01)
 */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { agent, BASE, BASES, code, commit, gitInit, INPUT, NOW, processes, record, SHA, user, workspace } from "./testkit/gate-tasks.test.ts";
import { says, tools } from "./testkit/gate-tools.test.ts";
import { uxData } from "./testkit/gate-ux.test.ts";

test("AC1: Planner opens EDT-06 twice with identical inputs", () => {
  const w = workspace();
  const first = gates.openTask(w.boot(), INPUT, agent("planner"));
  assert.equal(first.ok && first.created, true);
  assert.deepEqual(record(first).repos, [{ path: "repos/app" }, { path: "repos/lib" }]);
  assert.deepEqual([record(first).gate, record(first).revision, record(first).plan], ["planned", 1, "docs/plan.md"]);
  const text = w.read();
  // The same places, typed another way: a folder inside the repo, an absolute path, a symlink, a repeated repo.
  symlinkSync(join(w.root, "repos/lib"), join(w.root, "alias"));
  const again = gates.openTask(w.boot(), { ...INPUT, id: " edt-06 ", plan: join(w.root, "docs/../docs/plan.md"), repos: ["repos/app/src", "alias", "repos/lib"] }, agent("engineer"));
  assert.equal(again.ok && again.created, false);
  assert.deepEqual(record(again), record(first));
  assert.equal(w.read(), text);
  assert.deepEqual(readdirSync(join(w.root, ".agents/gates")), ["EDT-06.json"]);
});

test("AC1 negative: missing plan, unsafe ID or same ID with conflicting plan -> refused", () => {
  const w = workspace();
  const open = (over: Partial<gates.OpenInput>, actor = agent("planner")) => code(gates.openTask(w.boot(), { ...INPUT, ...over }, actor));
  for (const id of ["", "../EDT-06", "EDT-06/x", "EDT-06.json", "EDT_06", "P03", "3", "EDT-06-extra", "EDT-06\n..", "E-1", "edt-\u0660\u0661"]) assert.equal(open({ id }), "bad-id", JSON.stringify(id));
  for (const plan of ["docs/none.md", "docs", "", "../outside.md", "/etc/hosts"]) assert.equal(open({ plan }), "no-plan", plan);
  for (const repos of [[], ["docs"], ["repos/none"], [""], ["repos/app", "docs"], [tmpdir()]]) assert.equal(open({ repos }), "no-repo", repos.join());
  for (const actor of [agent("critic"), agent("uxer"), agent("constructor"), user]) assert.equal(open({}, actor), "not-allowed");
  assert.equal(code(gates.openTask({ ...w.boot(), roles: {} }, INPUT, agent("planner"))), "not-allowed", "no configured role, no opener");
  assert.equal(existsSync(join(w.root, ".agents")), false, "a refusal writes nothing");
  // "a, b" is one repo whose name reads like the two repos a and b (review 1 F1).
  for (const repo of ["a", "b", "a, b"]) gitInit(join(w.root, repo));
  assert.equal(open({ id: "GAT-01", repos: ["a", "b"] }), "ok");
  assert.equal(open({ id: "GAT-01", repos: ["a, b"] }), "conflict");
  assert.equal(open({}), "ok");
  const text = w.read();
  for (const over of [{ plan: "docs/other.md" }, { repos: ["repos/app"] }, { ui: true }]) {
    const out = gates.openTask(w.boot(), { ...INPUT, ...over }, agent("planner"));
    assert.deepEqual([code(out), !out.ok && out.revision, !out.ok && out.gate], ["conflict", 1, "planned"]);
  }
  assert.equal(w.read(), text);
});

test("AC2: restart and gate_status", () => {
  const w = workspace();
  gates.openTask(w.boot(), INPUT, agent("planner"));
  record(gates.append(w.boot(), "EDT-06", 1, { event: "approve", sha256: SHA }, user));
  const started = record(gates.append(w.boot(), "EDT-06", 2, { event: "start", bases: BASES }, agent("engineer")));
  const before = w.read();
  const status = gates.taskStatus(w.boot(), "edt-06");
  assert.ok(status.ok);
  assert.deepEqual(status.task, started);
  assert.deepEqual(status.actions, [{ event: "submit", to: "review", by: "developer" }]);
  const { plan, approval, author, repos, history } = status.task;
  assert.deepEqual([plan, approval, author], ["docs/plan.md", { sha256: SHA, at: NOW }, agent("engineer")]);
  assert.deepEqual(repos, [{ path: "repos/app", base: BASE }, { path: "repos/lib", base: BASES["repos/lib"] }]);
  assert.deepEqual(history.map((h) => [h.revision, h.event, h.from, h.to, h.by]), [[1, "open", undefined, "planned", agent("planner")], [2, "approve", "planned", "approved", user], [3, "start", "approved", "implementing", agent("engineer")]]);
  assert.equal(w.read(), before, "reading changes nothing");

  // The budget is written by GAT-07; here only that a stored one comes back and a later move keeps it. Round and findings: gat-03.test.ts.
  const budget = { tokens: 1200, limit: 5000 };
  writeFileSync(w.file("EDT-06"), JSON.stringify({ ...started, budget }));
  const checks = Object.entries(BASES).map(([repo, commit]) => ({ repo, commit, command: "npm test", output: "", status: "passed" as const }));
  record(gates.append(w.boot(), "EDT-06", 3, { event: "submit", review: { commits: BASES, checks } }, agent("engineer")));
  const later = gates.taskStatus(w.boot(), "EDT-06");
  assert.ok(later.ok);
  assert.deepEqual([later.task.findings, later.task.round, later.budget, later.task.gate], [[], 0, budget, "review"]);

  gates.openTask(w.boot(), { ...INPUT, id: "UIX-1", ui: true }, agent("planner"));
  const ui = gates.taskStatus(w.boot(), "UIX-1");
  assert.deepEqual(ui.ok && [ui.actions, ui.budget], [[{ event: "submit-ux", to: "ux", by: "ux", via: "gate_submit_ux" }], null], "a UI task needs its evidence first");
  assert.equal(code(gates.taskStatus(w.boot(), "EDT-07")), "unknown-task");
});

test("AC2 negative: concurrent stale transition -> conflict and current revision without duplicate history", async () => {
  const w = workspace();
  const opened = await processes(w, 4, `const o = gates.openTask(deps, ${JSON.stringify(INPUT)}, { kind: "agent", session: "s" + process.pid, persona: "planner" }); console.log(o.created, o.record.revision);`);
  assert.deepEqual(opened.sort(), ["false 1", "false 1", "false 1", "true 1"], "four openers, one record");
  const moved = await processes(w, 4, `const o = gates.append(deps, "EDT-06", 1, { event: "approve", sha256: "${SHA}" }, { kind: "user", session: "s" }); console.log(o.ok, o.code, o.revision, o.gate);`);
  assert.deepEqual(moved.sort(), ["false stale 2 approved", "false stale 2 approved", "false stale 2 approved", "true undefined undefined undefined"]);
  const status = gates.taskStatus(w.boot(), "EDT-06");
  assert.deepEqual(status.ok && [status.task.revision, status.task.history.length], [2, 2]);
});

test("AC3: non-UI planned plus approve EDT-06", () => {
  const w = workspace();
  gates.openTask(w.boot(), INPUT, agent("planner"));
  assert.match(says(w.boot(), "ok, approve EDT-06") ?? "", /EDT-06 is approved for docs\/plan\.md as it is now \(revision 2\)/);
  const task = JSON.parse(w.read()) as gates.TaskRecord;
  // printf '# plan\n' | shasum -a 256
  assert.deepEqual([task.gate, task.approval], ["approved", { sha256: "98acf32e1a70004b64cf74fc3195fbc6427da37e3987a4cec001ff107f09b844", at: NOW }]);
  assert.deepEqual(task.history.at(-1)?.by, { kind: "user", session: "s1" });
});

test("AC3 negative: UI task before ux or approval for a different task -> no transition", () => {
  const w = workspace();
  gates.openTask(w.boot(), INPUT, agent("planner"));
  gates.openTask(w.boot(), { ...INPUT, id: "UIX-1", ui: true }, agent("planner"));
  const before = [w.read(), w.read("UIX-1")];
  assert.match(says(w.boot(), "approve UIX-1") ?? "", /UIX-1 was not approved: .*needs its UX evidence first/);
  assert.match(says(w.boot(), "approve EDT-07") ?? "", /EDT-07 was not approved: .*not open/);
  for (const prompt of ["approve P03", "please do not approve EDT-06", "approve EDT-06 if the tests pass", "approve EDT-06. \u0130ptal.", "approve EDT-06. Cancel that.", "approve EDT-06\nvazge\u00e7tim", "approve EDT-06. Hay\u0131r, iptal et.", "he said \"approve EDT-06\"", "is EDT-06 done?"]) assert.equal(says(w.boot(), prompt), undefined, prompt);
  assert.equal(says(w.boot(), "approve EDT-06", { child: true }), undefined, "a child is not the user");
  assert.equal(code(gates.approveTask(w.boot(), "EDT-06", agent("engineer"))), "not-allowed");
  assert.deepEqual([w.read(), w.read("UIX-1")], before);
});

test("AC4: approved developer request with unchanged plan", () => {
  const w = workspace();
  const heads = { app: commit(join(w.root, "repos/app")), lib: commit(join(w.root, "repos/lib")) };
  assert.notEqual(heads.app, heads.lib);
  gates.openTask(w.boot(), INPUT, agent("planner"));
  says(w.boot(), "approve EDT-06. Then tell me what is left.");
  const task = record(gates.requestMove(w.boot(), { task: "EDT-06", to: "implementing", revision: 2 }, agent("builder")));
  assert.deepEqual([task.gate, task.revision, task.author], ["implementing", 3, agent("builder")]);
  assert.deepEqual(task.repos, [{ path: "repos/app", base: heads.app }, { path: "repos/lib", base: heads.lib }]);
});

test("AC4 negative: plan drift -> invalidate approval, require new UX evidence if affected and fresh approval", () => {
  const w = workspace();
  for (const repo of ["repos/app", "repos/lib"]) commit(join(w.root, repo));
  gates.openTask(w.boot(), INPUT, agent("planner"));
  says(w.boot(), "approve EDT-06");
  appendFileSync(join(w.root, "docs/plan.md"), " ");
  const go = (revision: number) => gates.requestMove(w.boot(), { task: "EDT-06", to: "implementing", revision }, agent("engineer"));
  const drift = go(2);
  assert.deepEqual([code(drift), !drift.ok && drift.gate, !drift.ok && drift.revision], ["plan-changed", "planned", 3]);
  const now = gates.taskStatus(w.boot(), "EDT-06");
  assert.deepEqual(now.ok && [now.task.approval, now.task.history.at(-1)?.event, now.actions.map((a) => a.event)], [undefined, "plan-changed", ["approve"]]);
  const early = go(3);
  assert.match(early.ok ? "" : `${early.code} ${early.recover}`, /^illegal-move From planned: the user approves with "approve EDT-06"/);
  assert.match(says(w.boot(), "approve EDT-06") ?? "", /revision 4/);
  assert.equal(code(go(4)), "ok");
  // With a user interface the evidence is needed again too.
  gates.openTask(w.boot(), { ...INPUT, id: "UIX-1", ui: true }, agent("planner"));
  record(gates.append(w.boot(), "UIX-1", 1, { event: "submit-ux", ux: uxData(w.boot()) }, agent("uxer")));
  says(w.boot(), "approve UIX-1");
  rmSync(join(w.root, "docs/plan.md"));
  const start = (revision: number) => gates.requestMove(w.boot(), { task: "UIX-1", to: "implementing", revision }, agent("engineer"));
  assert.equal(code(start(3)), "no-plan", "a missing plan voids nothing");
  writeFileSync(join(w.root, "docs/plan.md"), "# new\n");
  assert.equal(code(start(3)), "plan-changed");
  const ui = gates.taskStatus(w.boot(), "UIX-1");
  assert.deepEqual(ui.ok && ui.actions, [{ event: "submit-ux", to: "ux", by: "ux", via: "gate_submit_ux" }]);
});

test("AC5: read status from another authorized session", async () => {
  const w = workspace();
  for (const repo of ["repos/app", "repos/lib"]) commit(join(w.root, repo));
  const { id: task, ...input } = INPUT;
  const mine = tools(w.boot(), { s1: { persona: "planner", model: "m1" } });
  assert.deepEqual(mine.names, ["gate_open", "gate_status", "gate_request_transition", "gate_submit_ux", "gate_submit_review", "gate_submit_fix"]);
  assert.equal((await mine.call("gate_open", { task, ...input, session: "s1" })).created, true);
  says(w.boot(), "approve EDT-06");
  const other = tools(w.boot(), { s2: { persona: "engineer", model: "m2" } });
  const seen = await other.call("gate_status", { task });
  const started = await other.call("gate_request_transition", { task, to: "implementing", revision: seen.task.revision, session: "s2" });
  assert.deepEqual(started.record.author, { kind: "agent", session: "s2", persona: "engineer", model: "m2" });
  const [a, b] = [await mine.call("gate_status", { task }), await other.call("gate_status", { task })];
  assert.deepEqual(a, b);
  assert.deepEqual(a.task.history.map((h: gates.HistoryEntry) => h.event), ["open", "approve", "start"]);
});
