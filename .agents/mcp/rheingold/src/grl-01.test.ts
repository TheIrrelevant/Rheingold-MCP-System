/*
 * ---metadata---
 * type: test
 * @description: GRL-01 acceptance tests (ADR 0023): a new task on a repo below GITHUB/ needs its approved ARCHITECTURE.md (AC1), exempt repos and repos elsewhere are not asked (AC2), an open task never again (AC3); only a lead opens a plan (AC4), a developer selects an open or a done one (AC5); the live plugin hands over the reader and the exempt list (AC6); the instructions say the same (AC7).
 * @layer: test
 * @depends: testkit/gate-live.test.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts, features/arch/index.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GRL-01)
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isApproved } from "./features/arch/index.ts";
import * as gates from "./features/gates/index.ts";
import { createConfig } from "./infra/config.ts";
import { live } from "./testkit/gate-live.test.ts";
import { agent, code, gitInit, INPUT, record, roles, user, workspace } from "./testkit/gate-tasks.test.ts";
import { tools } from "./testkit/gate-tools.test.ts";

const APP = { id: "APP-01", plan: "docs/plan.md", repos: ["GITHUB/App"], ui: false };
const design = (status: string) => `---\ntype: architecture\nstatus: ${status}\n---\n\n# App\n`;

/** A workspace with the projects App and Kit; `exempt` as the config gives it. */
function projects(exempt: readonly string[] = []) {
  const w = workspace();
  for (const name of ["App", "Kit"]) gitInit(join(w.root, "GITHUB", name));
  const file = join(w.root, "GITHUB/App/ARCHITECTURE.md");
  const deps = (): gates.GateDeps => ({ ...w.boot(), roles: { ...roles, planner: ["planner", "dslead"] }, design: { approved: isApproved, exempt } });
  const open = (over: Partial<gates.OpenInput> = {}, persona = "planner") => gates.openTask(deps(), { ...APP, ...over }, agent(persona));
  return { w, file, deps, open, stored: (id: string) => existsSync(w.file(id)) };
}

/** `gates` of a workspace config with this exempt value. */
function configured(exempt: unknown) {
  const root = mkdtempSync(join(tmpdir(), "grl01-"));
  writeFileSync(join(root, "rheingold.config.json"), JSON.stringify({ gates: { roles, architecture: { exempt } } }));
  return createConfig(root, {}).gates?.architecture?.exempt;
}

test("AC1: a project without an approved architecture opens no task", async () => {
  const p = projects();
  assert.equal(code(p.open()), "no-architecture", "no file");
  for (const status of ["draft", "superseded", "approved-pending", "approved\nstatus: draft"]) {
    writeFileSync(p.file, design(status));
    assert.equal(code(p.open()), "no-architecture", status);
  }
  const { call } = tools(p.deps(), { s1: { persona: "planner", model: "m" } });
  const { id: task, ...input } = APP;
  const told = await call("gate_open", { task, ...input, session: "s1" });
  assert.equal(told.code, "no-architecture");
  assert.match(told.reason, /GITHUB\/App\/ARCHITECTURE\.md is not approved/);
  assert.match(told.recover, /example-architect writes it.*outside a task.*the user approves it with "approve architecture"/);
  assert.equal(p.stored("APP-01"), false, "no record is made");

  writeFileSync(p.file, design("approved"));
  const two = p.open({ repos: ["GITHUB/App", "GITHUB/Kit"] });
  assert.equal(code(two), "no-architecture", "one of two repos without it");
  assert.match(two.ok ? "" : two.reason, /GITHUB\/Kit has no ARCHITECTURE\.md/);
  assert.equal(p.stored("APP-01"), false);
  const out = p.open();
  assert.deepEqual([out.ok && out.created, record(out).repos], [true, [{ path: "GITHUB/App" }]]);
});

test("AC1 negative: the approved architecture of another project opens nothing (CR-1)", () => {
  const p = projects();
  writeFileSync(join(p.w.root, "GITHUB/Kit/ARCHITECTURE.md"), design("approved"));
  symlinkSync(join(p.w.root, "GITHUB/Kit/ARCHITECTURE.md"), p.file);
  const out = p.open();
  assert.equal(code(out), "no-architecture");
  assert.match(out.ok ? "" : out.reason, /GITHUB\/App\/ARCHITECTURE\.md is no file of its own, it leads to GITHUB\/Kit\/ARCHITECTURE\.md/);
  assert.equal(p.stored("APP-01"), false, "no record is made");
  assert.equal(code(p.open({ repos: ["GITHUB/Kit"] })), "ok", "its own project opens");
});

test("AC2: exempt repos and repos outside the projects are not asked", () => {
  const p = projects(["GITHUB/Kit"]);
  assert.equal(code(p.open({ id: "KIT-01", repos: ["GITHUB/Kit"] })), "ok");
  assert.equal(code(p.open({ id: "OWN-01", repos: ["repos/app"] })), "ok");
  assert.equal(code(p.open({ repos: ["GITHUB/Kit", "GITHUB/App"] })), "no-architecture", "the other repo is still asked");
  // Only where letter case names the same folder is github/app that repo; elsewhere it is no repo at all.
  const small = existsSync(join(p.w.root, "github/app")) ? "no-architecture" : "no-repo";
  assert.equal(code(p.open({ repos: ["github/app"] })), small);
  assert.deepEqual(configured(["GITHUB/Kit"]), ["GITHUB/Kit"]);
  for (const value of ["GITHUB/Kit", { 0: "GITHUB/Kit" }, ["GITHUB/Kit", 5], null]) {
    assert.deepEqual(configured(value), [], JSON.stringify(value));
    assert.equal(code(projects(configured(value)).open({ repos: ["GITHUB/Kit"] })), "no-architecture");
  }
});

test("AC3: an open task is selected without the question", () => {
  const p = projects();
  writeFileSync(p.file, design("approved"));
  const first = record(p.open());
  rmSync(p.file);
  const again = p.open();
  assert.deepEqual([again.ok && again.created, record(again)], [false, first]);
  assert.equal(code(p.open({}, "engineer")), "ok", "a developer selects it too");
  assert.equal(code(p.open({ id: "APP-02" })), "no-architecture");
  assert.equal(p.stored("APP-02"), false);
});

test("AC4: only a lead opens a plan", async () => {
  const p = projects();
  for (const persona of ["engineer", "builder", "critic", "uxer"]) {
    const out = p.open(INPUT, persona);
    assert.equal(code(out), "not-allowed", persona);
    assert.match(out.ok ? "" : out.reason, new RegExp(`^${persona} opens no plan; a team lead does: planner or dslead `));
  }
  assert.equal(code(gates.openTask(p.deps(), INPUT, user)), "not-allowed");
  assert.equal(p.stored("EDT-06"), false);
  const { call } = tools(p.deps(), { s1: { persona: "engineer", model: "m" } });
  const { id: task, ...input } = INPUT;
  const told = await call("gate_open", { task, ...input, session: "s1" });
  assert.deepEqual([told.code, /planner or dslead/.test(told.reason)], ["not-allowed", true], "the tool names the leads");
  assert.deepEqual([p.open(INPUT), p.open({ ...INPUT, id: "DSG-01" }, "dslead")].map((out) => out.ok && out.created), [true, true]);
});

test("AC5: a developer selects an open or a done task", () => {
  const p = projects();
  const select = (persona: string, over: Partial<gates.OpenInput> = {}) => p.open({ ...INPUT, ...over }, persona);
  const opened = record(select("planner"));
  const mine = select("engineer");
  assert.deepEqual([mine.ok && mine.created, record(mine)], [false, opened]);
  assert.equal(code(select("engineer", { plan: "docs/other.md" })), "conflict");
  // Done by the engine's own moves, so the stored history is a legal one.
  const move = (revision: number, change: gates.Change, by: gates.Actor) => record(gates.append(p.deps(), "EDT-06", revision, change, by));
  const commits = { "repos/app": "b".repeat(40), "repos/lib": "c".repeat(40) };
  const checks = Object.entries(commits).map(([repo, commit]) => ({ repo, commit, command: "npm test", output: "", status: "passed" as const }));
  move(1, { event: "approve", sha256: "a".repeat(64) }, user);
  move(2, { event: "start", bases: commits }, agent("engineer"));
  move(3, { event: "submit", review: { commits, checks } }, agent("engineer"));
  assert.equal(move(4, { event: "pass", review: { commits, checks, rulings: [] } }, agent("critic")).gate, "done");
  const done = select("engineer");
  assert.deepEqual([done.ok && done.created, record(done).gate], [false, "done"]);
  assert.equal(code(select("critic")), "illegal-move");
});

test("AC6: the live plugin asks for the architecture", async () => {
  const t = await live({});
  gitInit(join(t.w.root, "GITHUB/App"));
  const open = async (task: string) => (await t.connect())("planner", "gate_open", { task, plan: APP.plan, repos: APP.repos, ui: false });
  assert.equal((await open("APP-01")).code, "no-architecture", "a config without gates.architecture exempts nobody");
  t.configure({}, { architecture: { exempt: ["GITHUB/App"] } });
  assert.equal((await open("APP-02")).ok, true);
  t.configure({});
  writeFileSync(join(t.w.root, "GITHUB/App/ARCHITECTURE.md"), design("approved"));
  assert.equal((await open("APP-01")).ok, true);
  t.close();
});

const PROTOCOL = ".agents/rules/gates.md";
/** The instructions of the repository this test lies in; a missing one is an error, never a skip (CR-2). */
const instruction = (path: string) => readFileSync(join(import.meta.dirname, "../../..", path.replace(/^\.agents\//, "")), "utf8");
const identity = (persona: string) => `.agents/personas/${persona}/identity.md`;

/** What an instruction does not say as the engine does it. */
function unsaid(text: (path: string) => string): string[] {
  const protocol = text(PROTOCOL);
  const planned = protocol.split("\n").find((line) => line.startsWith("| `planned` |")) ?? "";
  const lead = text(identity("dslead"));
  return [
    ...(["planner", "dslead"].every((name) => planned.includes(name)) && !planned.includes("developer") ? [] : ["who opens"]),
    ...["`no-architecture`", "`not-allowed`", "monthly plan"].filter((word) => !protocol.includes(word)),
    ...["root", "builder"].filter((name) => !/`gate_open`[^.;]*only selects/.test(text(identity(name)))),
    ...[PROTOCOL, ".agents/skills/planner/create-story/SKILL.md"].filter((path) => !lead.includes(path))
  ];
}

test("AC7: the instructions name who opens a plan", { skip: "needs the private workspace" }, () => {
  const text = instruction;
  assert.deepEqual(unsaid(text), []);
  assert.throws(() => instruction(".agents/rules/none.md"), /ENOENT/, "a missing instruction fails");
  const changed = (path: string, from: string | RegExp) => unsaid((asked) => (asked === path ? text(asked).replaceAll(from as string, "") : text(asked)));
  assert.deepEqual(changed(identity("root"), "only selects"), ["root"]);
  assert.deepEqual(changed(identity("builder"), "only selects"), ["builder"]);
  assert.deepEqual(changed(identity("dslead"), PROTOCOL), [PROTOCOL]);
  assert.deepEqual(changed(identity("dslead"), ".agents/skills/planner/create-story/SKILL.md"), [".agents/skills/planner/create-story/SKILL.md"]);
});
