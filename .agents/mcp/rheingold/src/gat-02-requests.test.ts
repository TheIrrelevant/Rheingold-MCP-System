/*
 * ---metadata---
 * type: test
 * @description: Refusals and corner cases of GAT-02b: requests the engine does not grant and the way on they name, repositories without a commit, moved or answered by an inherited GIT_DIR, a repeated or renewed approval, two starts at once, and the session a gate tool may name (hook rule session-gate).
 * @depends: features/gates/index.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts, testkit/hooks/adapters.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: UX evidence comes by its own tool, with the user's permission (GAT-04a)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { approvalTargets, isCommanded } from "./kernel/index.ts";
import { agent, code, commit, gitInit, INPUT, processes, record, user, workspace } from "./testkit/gate-tasks.test.ts";
import { says, tools } from "./testkit/gate-tools.test.ts";
import { uxData } from "./testkit/gate-ux.test.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { writeState } from "./testkit/hooks/session-gate.test.ts";

/** An approved task on two repositories with a commit each. */
function approved() {
  const w = workspace();
  const heads = ["repos/app", "repos/lib"].map((repo) => commit(join(w.root, repo)));
  gates.openTask(w.boot(), INPUT, agent("planner"));
  says(w.boot(), "approve EDT-06");
  const go = (over: Partial<gates.MoveRequest> = {}, actor = agent("engineer")) => gates.requestMove(w.boot(), { task: "EDT-06", to: "implementing", revision: 2, ...over }, actor);
  return { ...w, heads, go };
}

test("AC5 negative: direct state assignment, missing check adapter or skipped stage -> reason and allowed recovery", async () => {
  const w = approved();
  const { call } = tools(w.boot(), { s1: { persona: "engineer", model: "m" }, s3: { persona: "critic", model: "m" }, s4: { problem: "different authors" }, s5: {} });
  const ask = (to: string, revision = 2, session = "s1") => call("gate_request_transition", { task: "EDT-06", to, revision, session });
  const before = w.read();
  for (const to of ["done", "review", "approved", "planned", "ux", "", "nonsense"]) {
    const out = await ask(to);
    assert.deepEqual([out.isError, out.code, out.gate], [true, "illegal-move", "approved"], to);
    assert.match(out.recover, /From approved: start to implementing \(developer\)\.$/);
  }
  assert.equal((await ask("implementing", 1)).code, "stale");
  assert.equal((await ask("implementing", 2, "s3")).code, "not-allowed");
  assert.match((await ask("implementing", 2, "s4")).reason, /different authors/);
  assert.equal((await ask("implementing", 2, "s5")).code, "not-allowed", "a session without a persona");
  assert.equal((await ask("implementing", 2, "ghost")).code, "not-allowed");
  assert.equal((await call("gate_open", { task: "EDT-08", plan: INPUT.plan, repos: INPUT.repos, ui: false, session: "ghost" })).code, "not-allowed");
  assert.deepEqual([(await call("gate_status", { task: "EDT-08" })).code, w.read()], ["unknown-task", before]);
  assert.equal((await ask("implementing")).ok, true);
  const review = await ask("review", 3);
  assert.deepEqual([review.code, review.gate], ["no-check", "implementing"]);
  assert.match(`${review.reason} ${review.recover}`, /GAT-06.*Report the work to the user/);
  gates.openTask(w.boot(), { ...INPUT, id: "UIX-1", ui: true }, agent("planner"));
  const skip = gates.requestMove(w.boot(), { task: "UIX-1", to: "approved", revision: 1 }, agent("engineer"));
  assert.match(skip.ok ? "" : `${skip.code} ${skip.recover}`, /^illegal-move From planned: submit-ux to ux \(ux with gate_submit_ux\)/);
  assert.equal(code(gates.requestMove(w.boot(), { task: "UIX-1", to: "ux", revision: 1 }, agent("uxer"))), "illegal-move");
});

test("AC4 negative: only a developer voids a changed plan, and only the current revision", () => {
  const w = approved();
  appendFileSync(join(w.root, "docs/plan.md"), "x");
  const before = w.read();
  assert.deepEqual([code(w.go({}, agent("critic"))), code(w.go({ revision: 1 }))], ["not-allowed", "stale"]);
  assert.equal(w.read(), before);
});

test("AC4 negative: a repo without a commit, or that is no longer its own repository, starts nothing", () => {
  const bare = workspace();
  commit(join(bare.root, "repos/app"));
  gates.openTask(bare.boot(), INPUT, agent("planner"));
  says(bare.boot(), "approve EDT-06");
  const none = gates.requestMove(bare.boot(), { task: "EDT-06", to: "implementing", revision: 2 }, agent("engineer"));
  assert.match(none.ok ? "" : `${none.code} ${none.reason}`, /^no-repo repos\/lib has no commit/);
  const w = approved();
  const before = w.read();
  renameSync(join(w.root, "repos/lib/.git"), join(w.root, "lib.git"));
  assert.equal(code(w.go()), "no-repo");
  assert.equal(w.read(), before);
});

test("AC4: an inherited GIT_DIR changes neither the repo nor its base", () => {
  const w = approved();
  const other = join(w.root, "other");
  gitInit(other);
  writeFileSync(join(other, "x"), "x");
  const foreign = commit(other);
  process.env.GIT_DIR = join(other, ".git");
  try {
    assert.equal(code(gates.openTask(w.boot(), { ...INPUT, id: "EDT-09", repos: ["repos/app/src"] }, agent("planner"))), "no-repo", "git calls the folder itself a top level");
    const bases = record(w.go()).repos.map((r) => r.base);
    assert.deepEqual(bases, w.heads);
    assert.equal(bases.includes(foreign), false);
  } finally {
    delete process.env.GIT_DIR;
  }
});

test("AC3: the same approval again changes nothing, one for a changed plan counts for the new bytes", () => {
  const w = approved();
  const before = w.read();
  assert.match(says(w.boot(), "approve EDT-06") ?? "", /is approved .*revision 2/);
  assert.equal(w.read(), before);
  const first = (JSON.parse(before) as gates.TaskRecord).approval?.sha256;
  appendFileSync(join(w.root, "docs/plan.md"), "more");
  assert.match(says(w.boot(), "approve EDT-06") ?? "", /revision 4/);
  const status = gates.taskStatus(w.boot(), "EDT-06");
  assert.ok(status.ok);
  assert.notEqual(status.task.approval?.sha256, first);
  assert.deepEqual(status.task.history.map((h) => h.event), ["open", "approve", "plan-changed", "approve"]);
  record(w.go({ revision: 4 }));
  assert.equal(code(gates.approveTask(w.boot(), "EDT-06", user)), "illegal-move", "nothing to approve while implementing");
  assert.equal(says(w.boot(), "approve EDT-06", {}, true), undefined, "a launched child");
});

test("AC4 negative: a plan changed while implementing voids the approval; the first base stays (review 1 F2)", () => {
  for (const ui of [false, true]) {
    const w = workspace();
    const bases = ["repos/app", "repos/lib"].map((repo) => commit(join(w.root, repo)));
    gates.openTask(w.boot(), { ...INPUT, ui }, agent("planner"));
    const evidence = () => ui && record(gates.append(w.boot(), "EDT-06", rev(), { event: "submit-ux", ux: uxData(w.boot()) }, agent("uxer")));
    const rev = () => (JSON.parse(w.read()) as gates.TaskRecord).revision;
    const go = (to: string, actor = agent("engineer")) => gates.requestMove(w.boot(), { task: "EDT-06", to, revision: rev() }, actor);
    evidence();
    says(w.boot(), "approve EDT-06");
    record(go("implementing"));
    assert.equal(code(go("review")), "no-check", "control: the approved plan");
    commit(join(w.root, "repos/app"));
    appendFileSync(join(w.root, "docs/plan.md"), "more");
    assert.equal(code(go("review", agent("critic"))), "not-allowed");
    const out = go("review");
    assert.deepEqual([code(out), !out.ok && out.gate], ["plan-changed", "planned"]);
    const status = gates.taskStatus(w.boot(), "EDT-06");
    assert.deepEqual(status.ok && [status.task.approval, status.actions.map((a) => a.event)], [undefined, [ui ? "submit-ux" : "approve"]]);
    evidence();
    says(w.boot(), "approve EDT-06");
    const again = record(gates.requestMove(w.boot(), { task: "EDT-06", to: "implementing", revision: rev() }, agent("builder")));
    assert.deepEqual([again.author, again.repos.map((r) => r.base)], [agent("builder"), bases], "the commit made before still counts to the task");
    // The user may also approve the changed plan while it is being implemented; the UI task needs its evidence first.
    appendFileSync(join(w.root, "docs/plan.md"), "still more");
    assert.match(says(w.boot(), "approve EDT-06") ?? "", ui ? /needs its UX evidence first/ : /is approved for/);
  }
});

test("AC3, AC4: a plan that changes between the reading and the write is neither approved nor started (review 1 F3)", () => {
  const w = approved();
  const edit = () => appendFileSync(join(w.root, "docs/plan.md"), "x");
  const deps = w.boot();
  const slow: gates.GateDeps = { ...deps, places: { ...deps.places, head: (repo) => (repo === "repos/lib" && edit(), deps.places.head(repo)) } };
  const out = gates.requestMove(slow, { task: "EDT-06", to: "implementing", revision: 2 }, agent("engineer"));
  assert.deepEqual([code(out), !out.ok && out.gate], ["plan-changed", "planned"]);
  const before = w.read();
  let reads = 0;
  const moving: gates.GateDeps = { ...deps, places: { ...deps.places, digest: (plan) => (reads++ && edit(), deps.places.digest(plan)) } };
  assert.equal(code(gates.approveTask(moving, "EDT-06", user)), "plan-changed");
  assert.equal(w.read(), before);
});

test("AC3: a cancel takes every permission phrase back after a full stop, a comma or a new line, other words do not (review 2 F9, F10)", () => {
  const taken = ["iptal", "iptal et", "cancel that", "vazge\u00e7tim", "vazge\u00e7iyorum", "hay\u0131r, iptal et", "bo\u015fver", "never mind", "dur"];
  const kept = ["vazge\u00e7medim", "vazge\u00e7mem", "iptal edilen testi de sil", "no tests needed", "thanks"];
  const opens = (tail: string) => [approvalTargets(`approve EDT-06${tail}`).length === 1, isCommanded(`go generate${tail}`, /go generate\b/)];
  for (const sep of [". ", ", ", "\n"]) {
    for (const word of taken) assert.deepEqual(opens(sep + word), [false, false], JSON.stringify(sep + word));
  }
  for (const word of kept) assert.deepEqual(opens(`. ${word}`), [true, true], word);
});

test("AC4: two developers that start at once -> one author", async () => {
  const w = approved();
  const outs = await processes(w, 3, `const o = gates.requestMove(deps, { task: "EDT-06", to: "implementing", revision: 2 }, { kind: "agent", session: "s" + process.pid, persona: "engineer" }); console.log(o.ok || o.code);`);
  assert.deepEqual(outs.sort(), ["stale", "stale", "true"]);
});

test("AC5: a gate tool passes the hook only with the session's own id, persona and model", () => {
  const session_id = `gat02-${randomUUID()}`;
  const allow = (tool: string, session: string) => {
    const out = handle("/ws", { hook_event_name: "PreToolUse", session_id, tool_name: `mcp__rheingold__${tool}`, tool_input: { task: "EDT-06", session } });
    return out.kind === "verdict" ? out.verdict : undefined;
  };
  assert.equal(allow("gate_open", session_id)?.allow, false, "no persona and model yet");
  writeState(session_id, { persona: "planner", begun: { provider: "claude", model: "m" } });
  for (const tool of ["gate_open", "gate_request_transition"]) {
    assert.equal(allow(tool, session_id)?.allow, true, tool);
    assert.match(JSON.stringify(allow(tool, "another")), new RegExp(`${tool} needs this session's own id`));
  }
  assert.equal(allow("gate_status", "")?.allow, true, "reading names nobody");
  for (const tool_name of ["mcp__other__gate_open_preview", "mcp__other_rheingold__gate_open"]) {
    const other = handle("/ws", { hook_event_name: "PreToolUse", session_id, tool_name, tool_input: {} });
    assert.equal(other.kind === "verdict" && other.verdict.allow, true, `${tool_name}: a tool of another server`);
  }
  const cursor = handle("/ws", { hook_event_name: "preToolUse", conversation_id: session_id, tool_name: "MCP:gate_open", tool_input: { session: "another" } });
  assert.equal(cursor.kind === "verdict" && cursor.verdict.allow, false, "Cursor names no server");
});
