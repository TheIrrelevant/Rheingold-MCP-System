/*
 * ---metadata---
 * type: test
 * @description: Integrity of the gate records (GAT-02a, review 1): places outside the workspace or its repositories, a linked store folder, ids nobody could approve, moves that bring too much or too little, histories no task can have taken, a busy lock and a failed write. Nothing is written, and a broken record is never taken for a missing one.
 * @depends: features/gates/index.ts, infra/config.ts, kernel/approval.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: review 3 fixes F16-F18
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { createConfig } from "./infra/config.ts";
import { createFs, createPaths } from "./infra/index.ts";
import { approvalTargets } from "./kernel/index.ts";
import { agent, BASE, BASES, code, gitInit, INPUT, processes, record, SHA, user, workspace } from "./testkit/gate-tasks.test.ts";

const planner = agent("planner");
const elsewhere = () => mkdtempSync(join(tmpdir(), "gat02-out-"));

test("AC1: a plan or repo that leads out of the workspace, or a git answer beside the folder, is refused", () => {
  const w = workspace();
  const out = elsewhere();
  writeFileSync(join(out, "plan.md"), "x");
  gitInit(out);
  symlinkSync(out, join(w.root, "door"));
  assert.equal(code(gates.openTask(w.boot(), { ...INPUT, plan: "door/plan.md" }, planner)), "no-plan");
  assert.equal(code(gates.openTask(w.boot(), { ...INPUT, repos: ["door"] }, planner)), "no-repo");
  const places = gates.createPlaces(createFs(), { run: () => `${join(w.root, "repos/lib")}\n` }, createPaths(w.root));
  assert.match(JSON.stringify(places.repo("repos/app/src")), /no git repository/, "F2");
  assert.deepEqual(places.repo("repos/lib"), { path: "repos/lib" });
  gitInit(join(w.root, "repos/app/vendor/inner"));
  assert.deepEqual(record(gates.openTask(w.boot(), { ...INPUT, repos: ["repos/app/vendor/inner"] }, planner)).repos, [{ path: "repos/app/vendor/inner" }], "a repository inside a repository is its own");
});

test("AC1: no record is written or read through a linked folder or file (F3)", () => {
  const w = workspace();
  const out = elsewhere();
  mkdirSync(join(w.root, ".agents"));
  symlinkSync(out, join(w.root, ".agents/gates"));
  assert.equal(code(gates.openTask(w.boot(), INPUT, planner)), "store");
  assert.equal(code(gates.taskStatus(w.boot(), "EDT-06")), "broken-record");
  assert.deepEqual(readdirSync(out), []);
  const v = workspace();
  gates.openTask(v.boot(), INPUT, planner);
  renameSync(v.file("EDT-06"), join(out, "EDT-06.json"));
  symlinkSync(join(out, "EDT-06.json"), v.file("EDT-06"));
  const both = (x: typeof v) => [code(gates.taskStatus(x.boot(), "EDT-06")), code(gates.openTask(x.boot(), INPUT, planner))];
  assert.deepEqual(both(v), ["broken-record", "store"]);
  // The target is gone: still a link, never a missing record (review 2 F11).
  rmSync(join(out, "EDT-06.json"));
  assert.deepEqual(both(v), ["broken-record", "store"]);
  assert.equal(lstatSync(v.file("EDT-06")).isSymbolicLink(), true, "the link stays");
  rmSync(out, { recursive: true });
  assert.deepEqual(both(w), ["broken-record", "store"]);
  assert.throws(() => w.files.read(join(w.root, "../x.json")), /outside/);
});

test("AC1: a link that appears while a change waits for the lock is refused, not replaced (review 2 F11)", async () => {
  const w = workspace();
  gates.openTask(w.boot(), INPUT, planner);
  const ready = join(w.root, "ready");
  mkdirSync(join(w.root, "elsewhere"));
  const waiting = processes(w, 1, `(await import("node:fs")).writeFileSync(${JSON.stringify(ready)}, ""); const o = gates.append(deps, "EDT-06", 1, { event: "approve", sha256: "${SHA}" }, { kind: "user", session: "s" }); console.log(o.ok || o.code + " " + o.reason);`);
  w.files.update(w.file("EDT-06"), () => {
    const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    for (let i = 0; i < 500 && !existsSync(ready); i++) wait(10);
    // The other process passes its first check and waits for this lock.
    wait(200);
    renameSync(w.file("EDT-06"), join(w.root, "moved.json"));
    // A folder cannot be read as a file: were it read before the check, the reason would say so (review 3 F16, F17).
    symlinkSync(join(w.root, "elsewhere"), w.file("EDT-06"));
    return undefined;
  });
  assert.match((await waiting)[0], /^store .*EDT-06\.json is a link/);
  assert.equal(lstatSync(w.file("EDT-06")).isSymbolicLink(), true);
});

test("AC1: every id the engine takes is one the user can approve (F4)", () => {
  for (const id of ["EDT-06", "gat-02a", "Rel-12"]) assert.deepEqual(approvalTargets(`approve ${id}`), [gates.taskId(id)]);
  for (const id of ["WHY-01", "how-1", "MI-01", "WHAT-2", "\u00df-01", "\u0131d-01", "\u017ft-1", "\u212at-1"]) assert.equal(gates.taskId(id), undefined, id);
});

test("AC1: the roles come from the workspace config, none without it", () => {
  const w = workspace();
  assert.equal(createConfig(w.root, {}).gates, undefined);
  writeFileSync(join(w.root, "rheingold.config.json"), JSON.stringify({ gates: { roles: { planner: ["planner", 3], ux: "uxer" } } }));
  const config = createConfig(w.root, {});
  assert.deepEqual(config.gates, { roles: { planner: ["planner"] } });
  assert.equal("gates" in config.layout, false);
});

test("AC2 negative: an illegal, foreign or incomplete move, or one that brings more, writes nothing (F5)", () => {
  const w = workspace();
  gates.openTask(w.boot(), INPUT, planner);
  let revision = 1;
  const go = (change: gates.Change & Record<string, unknown>, actor: gates.Actor, id = "EDT-06") => code(gates.append(w.boot(), id, revision, change, actor));
  const kept = (cases: Array<[() => string, string]>) => {
    const before = w.read();
    for (const [call, want] of cases) {
      assert.equal(call(), want, String(call));
      assert.equal(w.read(), before, String(call));
    }
  };
  kept([
    [() => go({ event: "start", bases: BASES }, agent("engineer")), "illegal-move"],
    [() => go({ event: "submit-ux" }, agent("uxer")), "illegal-move"],
    [() => go({ event: "approve", sha256: SHA }, agent("engineer")), "not-allowed"],
    [() => go({ event: "approve" }, user), "illegal-move"],
    [() => go({ event: "approve", sha256: "abc" }, user), "illegal-move"],
    [() => go({ event: "approve", sha256: SHA, bases: BASES }, user), "illegal-move"],
    [() => go({ event: "approve", sha256: SHA }, user, "EDT-07"), "unknown-task"]
  ]);
  assert.equal(existsSync(w.file("EDT-07")), false);
  const loose = { event: "approve", sha256: SHA, plan: "docs/other.md", ui: true, repos: [{ path: "../outside" }], history: [] };
  const approved = record(gates.append(w.boot(), "EDT-06", 1, loose, user));
  assert.deepEqual([approved.plan, approved.ui, approved.repos, approved.history.length], ["docs/plan.md", false, [{ path: "repos/app" }, { path: "repos/lib" }], 2], "the opening stays as it was");
  revision = 2;
  const short = { "repos/app": BASE };
  kept([
    [() => go({ event: "start" }, agent("engineer")), "illegal-move"],
    [() => go({ event: "start", bases: short }, agent("engineer")), "illegal-move"],
    [() => go({ event: "start", bases: { ...short, "../outside": BASE } }, agent("engineer")), "illegal-move"],
    [() => go({ event: "start", bases: { ...BASES, other: BASE } }, agent("engineer")), "illegal-move"],
    [() => go({ event: "start", bases: { ...BASES, "repos/lib": "main" } }, agent("engineer")), "illegal-move"],
    [() => go({ event: "start", bases: { ...BASES, "repos/lib": "c".repeat(41) } }, agent("engineer")), "illegal-move"],
    [() => go({ event: "start", bases: { ...BASES, "repos/lib": "c".repeat(63) } }, agent("engineer")), "illegal-move"],
    [() => go({ event: "start", bases: BASES }, agent("critic")), "not-allowed"]
  ]);
  const long = { ...BASES, "repos/lib": "d".repeat(64) };
  assert.equal(go({ event: "start", bases: long }, agent("engineer")), "ok", "a SHA-256 repository has 64 characters");
});

test("AC2 negative: a record no task can have is a visible stop, never a missing one (F6)", () => {
  const w = workspace();
  const good = record(gates.openTask(w.boot(), INPUT, planner));
  const change = (over: object) => JSON.stringify({ ...good, ...over });
  const [open] = good.history;
  const approve = { revision: 2, at: "now", event: "approve", from: "planned", to: "approved", by: user };
  const approved = { revision: 2, gate: "approved", approval: { sha256: SHA, at: "now" } };
  const cases = [
    "", "{", "[]", change({ schema: 2 }), change({ id: "EDT-07" }), change({ gate: "done" }), change({ revision: 2 }), change({ history: [] }),
    change({ approval: { sha256: "x", at: "now" } }), change({ approval: approved.approval }), change({ author: planner }),
    change({ repos: [] }), change({ repos: [{ path: "../out" }] }), change({ repos: [{ path: "a" }, { path: "a" }] }), change({ repos: [{ path: "a", base: BASE }] }),
    change({ plan: "../outside.md" }), change({ plan: "/etc/hosts" }), change({ history: [{ ...open, event: "start" }] }), change({ history: [{ ...open, by: user }] }),
    change({ ...approved, ui: true, history: [open, approve] }), change({ ...approved, history: [open, { ...approve, by: agent("engineer") }] }), change({ ...approved, history: [open, { ...approve, event: "accept" }] })
  ];
  for (const text of cases) {
    writeFileSync(w.file("EDT-06"), text);
    const outs: Array<{ ok: true } | gates.Refusal> = [gates.taskStatus(w.boot(), "EDT-06"), gates.openTask(w.boot(), INPUT, planner), gates.append(w.boot(), "EDT-06", 1, { event: "approve", sha256: SHA }, user)];
    assert.deepEqual(outs.map(code), ["broken-record", "broken-record", "broken-record"], text.slice(0, 400));
    assert.match(outs[1].ok ? "" : outs[1].recover, /tell the user: \.agents\/gates\/EDT-06\.json/);
    assert.equal(w.read(), text, "left as it is");
  }
  // A started task whose author or approval time differs from its history (review 2 F12).
  const begin = { revision: 3, at: "later", event: "start", from: "approved", to: "implementing", by: agent("engineer") };
  const started = { ...approved, revision: 3, gate: "implementing", author: begin.by, repos: good.repos.map((r) => ({ ...r, base: BASE })), history: [open, approve, begin] };
  const stands = (over: object) => {
    writeFileSync(w.file("EDT-06"), change({ ...started, ...over }));
    return code(gates.taskStatus(w.boot(), "EDT-06"));
  };
  assert.equal(stands({}), "ok");
  for (const author of [user, agent("builder"), { ...agent("engineer"), session: "other" }, { ...agent("engineer"), model: "x" }]) assert.equal(stands({ author }), "broken-record", JSON.stringify(author));
  assert.equal(stands({ approval: { sha256: SHA, at: "later" } }), "broken-record");
  const odd = { ...agent("engineer"), model: { name: "x" } };
  assert.equal(stands({ author: odd, history: [open, approve, { ...begin, by: odd }] }), "broken-record", "a model is a text (review 3 F18)");
  writeFileSync(w.file("EDT-06"), change({ ...approved, history: [open, approve] }));
  assert.equal(code(gates.taskStatus(w.boot(), "EDT-06")), "ok", "control: the same record with a legal history");
});

test("AC2 negative: an unreadable record, a busy lock or a failed write is reported and changes nothing (F8)", () => {
  const w = workspace();
  gates.openTask(w.boot(), INPUT, planner);
  const before = w.read();
  const approve = (deps: gates.GateDeps) => gates.append(deps, "EDT-06", 1, { event: "approve", sha256: SHA }, user);
  let busy = "";
  w.files.update(w.file("EDT-06"), () => void (busy = code(approve(w.boot()))));
  assert.equal(busy, "store");
  const deps = w.boot();
  const full: gates.GateStore = { ...deps.store, update: (id, change) => deps.store.update(id, (text) => { change(text); throw new Error("disk full"); }) };
  const failed = approve({ ...deps, store: full });
  assert.match(failed.ok ? "" : failed.reason, /disk full/);
  assert.equal(w.read(), before);
  assert.equal(code(approve(w.boot())), "ok", "the same call lands once the store works");
  mkdirSync(w.file("EDT-08"));
  assert.deepEqual([code(gates.taskStatus(w.boot(), "EDT-08")), code(gates.openTask(w.boot(), { ...INPUT, id: "EDT-08" }, planner))], ["broken-record", "store"]);
});
