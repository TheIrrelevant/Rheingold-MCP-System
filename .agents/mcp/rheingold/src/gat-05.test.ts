/*
 * ---metadata---
 * type: test
 * @description: GAT-05a: which task a session is bound to on the four hosts (AC1), also with calls at the same time, and the allowed writes of a developer (AC2, AC3). The proof of the caller is in gat-05-caller.test.ts, the refused writes are in gat-05-write.test.ts.
 * @layer: test
 * @depends: testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: a lead opens, root selects, with the user's permission (GRL-01)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approveTask, openTask, requestMove } from "./features/gates/index.ts";
import type { HookRule } from "./kernel/index.ts";
import { HOSTS, hosts } from "./testkit/gate-hosts.test.ts";
import { task } from "./testkit/gate-flow.test.ts";
import { agent, commit, INPUT, record, user, workspace } from "./testkit/gate-tasks.test.ts";

const OPEN = { task: INPUT.id, plan: INPUT.plan, repos: INPUT.repos, ui: false };
const OTHER = { task: "EDT-07", plan: "docs/other.md", repos: ["repos/app"], ui: false };
/** A lead opens EDT-06, then session `s` selects it as engineer. */
const selected = async (h: ReturnType<typeof hosts>, host: (typeof HOSTS)[number] = "claude") => {
  h.start(host, "lead", "planner");
  h.start(host, "s", "engineer");
  await h.call(host, "lead", "gate_open", OPEN);
  assert.equal((await h.call(host, "s", "gate_open", OPEN)).created, false, host);
};
const boom = (): never => {
  throw new Error("boom");
};
const reason = (verdict: { allow: boolean; reason?: string }) => (verdict.allow ? "allowed" : verdict.reason ?? "");

test("AC1: unbound quick edit -> existing guards alone decide", () => {
  const w = workspace();
  const store = { file: () => "x", read: boom, update: boom };
  const no: HookRule = { id: "guard", description: "", onPreTool: (ev) => (ev.path?.endsWith("locked.ts") ? { allow: false, reason: "guard" } : { allow: true }) };
  const h = hosts(w, { store }, (list) => [...list, no]);
  for (const host of HOSTS) {
    h.start(host, "quick", "engineer");
    assert.equal(h.write(host, "quick", join(w.root, "repos/app/src/a.ts")).allow, true, host);
    assert.equal(reason(h.write(host, "quick", join(w.root, "repos/app/locked.ts"))), "guard", host);
  }
  assert.deepEqual(h.errors, [], "no gate record was read");
});

test("AC1: an accepted gate write binds its session on every host, a status read does not", async () => {
  for (const host of HOSTS) {
    const w = workspace();
    const h = hosts(w);
    h.start(host, "planner", "planner");
    h.start(host, "reader", "engineer");
    const opened = await h.call(host, "planner", "gate_open", OPEN);
    assert.equal(opened.ok, true, `${host}: ${JSON.stringify(opened)}`);
    assert.equal(opened.warning, undefined);
    assert.equal(h.bound(host, "planner"), "EDT-06", host);
    assert.equal((await h.server("gate_status", { task: "EDT-06" })).ok, true);
    assert.equal(h.bound(host, "reader"), undefined, host);
    assert.deepEqual(HOSTS.filter((other) => h.bound(other, "planner")), [host], "bound in the record of its own host only");
    assert.equal(h.write(host, "planner", join(w.root, "docs/plan.md")).allow, true);
  }
});

test("AC1: a refused gate write binds nothing", async () => {
  const h = hosts(workspace());
  h.start("claude", "s", "planner");
  assert.equal((await h.call("claude", "s", "gate_open", { ...OPEN, plan: "docs/none.md" })).code, "no-plan");
  assert.equal(h.bound("claude", "s"), undefined);
});

test("AC1: bound missing record -> explicit blocked reason and rebind path", async () => {
  for (const host of HOSTS) {
    const w = workspace();
    const h = hosts(w);
    await selected(h, host);
    rmSync(w.file("EDT-06"));
    const file = join(w.root, "repos/app/src/a.ts");
    assert.match(reason(h.write(host, "s", file)), /EDT-06.*\.agents\/gates\/EDT-06\.json is missing.*gate_open/s, host);
    assert.equal((await h.call(host, "lead", "gate_open", OPEN)).created, true, host);
    assert.equal((await h.call(host, "s", "gate_open", OPEN)).ok, true, host);
    assert.match(reason(h.write(host, "s", file)), /EDT-06 is planned/, `${host}: the task is known again, its own rules hold`);
  }
});

test("AC1: an unreadable record holds the session, and naming another task does not free it", async () => {
  const w = workspace();
  const h = hosts(w);
  await selected(h);
  writeFileSync(w.file("EDT-06"), "{");
  assert.match(reason(h.write("claude", "s", join(w.root, "repos/app/src/a.ts"))), /cannot be used: it is no valid JSON.*tell the user/s);
  assert.match((await h.call("claude", "s", "gate_open", OTHER)).reason, /cannot be read/);
  assert.equal(h.bound("claude", "s"), "EDT-06");
});

test("AC1: ambiguous repo -> explicit blocked reason until it is back", async () => {
  const w = workspace();
  const h = hosts(w);
  await selected(h);
  const [repo, away] = [join(w.root, "repos/lib"), join(w.root, "repos/away")];
  renameSync(repo, away);
  mkdirSync(repo);
  assert.match(reason(h.write("claude", "s", join(w.root, "repos/app/a.ts"))), /repos\/lib is no longer the git repository.*Tell the user/s);
  rmSync(repo, { recursive: true });
  renameSync(away, repo);
  assert.match(reason(h.write("claude", "s", join(w.root, "repos/app/a.ts"))), /EDT-06 is planned/);
});

test("AC1: the author of a started task cannot turn to another one, a planner can", async () => {
  const w = workspace();
  for (const repo of INPUT.repos) commit(join(w.root, repo));
  const h = hosts(w);
  h.start("claude", "plan", "planner");
  h.start("claude", "dev", "engineer");
  await h.call("claude", "plan", "gate_open", OPEN);
  await h.call("claude", "plan", "gate_open", OTHER);
  assert.equal(h.bound("claude", "plan"), "EDT-07");
  const { revision } = record(approveTask(w.boot(), "EDT-06", user));
  const started = await h.call("claude", "dev", "gate_request_transition", { task: "EDT-06", to: "implementing", revision });
  assert.equal(started.record?.gate, "implementing", JSON.stringify(started));
  assert.equal(h.bound("claude", "dev"), "EDT-06");
  const before = readFileSync(w.file("EDT-07"), "utf8");
  const other = await h.call("claude", "dev", "gate_open", OTHER);
  assert.deepEqual([other.code, h.bound("claude", "dev")], ["conflict", "EDT-06"]);
  assert.match(other.reason, /author of EDT-06, which is implementing/);
  assert.equal(readFileSync(w.file("EDT-07"), "utf8"), before);
  assert.equal((await h.call("claude", "dev", "gate_open", OPEN)).ok, true, "its own task again");
});

/** EDT-06 is approved and ready to start; returns the call that starts it. */
function ready() {
  const w = workspace();
  for (const repo of INPUT.repos) commit(join(w.root, repo));
  record(openTask(w.boot(), INPUT, agent("planner")));
  const { revision } = record(approveTask(w.boot(), "EDT-06", user));
  return { w, start: { task: "EDT-06", to: "implementing", revision } };
}

test("AC1: a start and another task in one moment -> the author stays with the started one", async () => {
  const { w, start } = ready();
  const h = hosts(w);
  h.start("claude", "dev", "engineer");
  const [started, other] = await Promise.all([h.call("claude", "dev", "gate_request_transition", start), h.call("claude", "dev", "gate_open", OTHER)]);
  assert.deepEqual([started.ok, other.code, h.bound("claude", "dev")], [true, "conflict", "EDT-06"]);
  assert.throws(() => readFileSync(w.file("EDT-07")), /ENOENT/);
});

test("AC1: a start in another server process meanwhile -> its binding stands, with a visible warning", async () => {
  const { w, start } = ready();
  record(openTask(w.boot(), { id: "EDT-07", plan: OTHER.plan, repos: OTHER.repos, ui: false }, agent("planner")));
  const real = w.boot().store;
  let h: ReturnType<typeof hosts>;
  const update: typeof real.update = (id, change) => {
    if (id === "EDT-07") {
      record(requestMove(w.boot(), start, { kind: "agent", session: "dev", persona: "engineer", model: "m" }));
      h.store("claude").patch("dev", "gates", "gateTask", "EDT-06");
    }
    real.update(id, change);
  };
  h = hosts(w, { store: { ...real, update } });
  h.start("claude", "dev", "engineer");
  const opened = await h.call("claude", "dev", "gate_open", OTHER);
  assert.equal(opened.ok, true);
  assert.match(opened.warning, /stays with its task.*author of EDT-06/);
  assert.equal(h.bound("claude", "dev"), "EDT-06");
});

test("AC2: Engineer fixes an open finding -> allowed", async () => {
  const t = await task();
  await t.found();
  for (const host of HOSTS) {
    t.h.start(host, `dev-${host}`, "engineer");
    t.h.store(host).patch(`dev-${host}`, "gates", "gateTask", "EDT-06");
    assert.equal(reason(t.h.write(host, `dev-${host}`, t.file)), "allowed", host);
  }
  assert.equal(reason(t.h.write("claude", "dev", t.file)), "allowed");
});

test("AC3: authorized edit in a task repo -> allowed", async () => {
  const t = await task();
  for (const path of ["repos/app/src/a.ts", "repos/lib/new/deep/b.ts", "docs/notes.md"]) assert.equal(reason(t.h.write("claude", "dev", join(t.w.root, path))), "allowed", path);
});
