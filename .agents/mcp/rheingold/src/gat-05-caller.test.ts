/*
 * ---metadata---
 * type: test
 * @description: GAT-05a, deviation 1 of the step file: a gate tool acts only for the session that makes the call, with the content it was seen with, also when hook rules are broken or missing.
 * @layer: test
 * @depends: testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, split of gat-05.test.ts (GAT-05a review 1)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FIELDS, provenCaller } from "./features/gates/index.ts";
import { createHasher } from "./infra/index.ts";
import type { HookRule } from "./kernel/index.ts";
import { hosts } from "./testkit/gate-hosts.test.ts";
import { INPUT, workspace } from "./testkit/gate-tasks.test.ts";

const OPEN = { task: INPUT.id, plan: INPUT.plan, repos: INPUT.repos, ui: false };
const OTHER = { task: "EDT-07", plan: "docs/other.md", repos: ["repos/app"], ui: false };
const boom = (): never => {
  throw new Error("boom");
};
const reason = (verdict: { allow: boolean; reason?: string }) => (verdict.allow ? "allowed" : verdict.reason ?? "");

test("deviation 1: a call no hook has seen, or that names another session, writes nothing", async () => {
  const w = workspace();
  const h = hosts(w);
  h.start("claude", "a", "planner");
  h.start("claude", "b", "karl");
  const none = await h.server("gate_open", { ...OPEN, session: "a" });
  assert.deepEqual([none.isError, none.code], [true, "not-allowed"]);
  assert.match(none.reason, /no hook has seen session "a"/);
  assert.match(reason(h.announce("claude", "b", "gate_open", { ...OPEN, session: "a" })), /own id/);
  assert.equal((await h.server("gate_open", { ...OPEN, session: "a" })).ok, false);
  assert.throws(() => w.read(), /ENOENT/);
});

test("deviation 1: broken rules refuse, they do not let a borrowed name through", async () => {
  const w = workspace();
  const noSessionGate = hosts(w, {}, ([first, gates]) => [{ ...first, onPreTool: boom }, gates]);
  noSessionGate.start("claude", "a", "planner");
  noSessionGate.start("claude", "b", "karl");
  assert.equal(noSessionGate.announce("claude", "b", "gate_open", { ...OPEN, session: "a" }).allow, true, "the broken rule lets the call pass");
  assert.match((await noSessionGate.server("gate_open", { ...OPEN, session: "a" })).reason, /no hook has seen/);
  for (const broken of [([first, gates]: HookRule[]) => [first, { ...gates, onAllowed: boom }], ([first]: HookRule[]) => [first]]) {
    const h = hosts(w, {}, broken);
    h.start("claude", "a", "planner");
    const out = await h.call("claude", "a", "gate_open", OPEN);
    assert.match(out.reason, /no hook has seen/);
    assert.match(out.recover, /tell the user/);
  }
  assert.throws(() => w.read(), /ENOENT/);
});

test("deviation 1: one print proves one call, of that content, until the next prompt", async () => {
  const w = workspace();
  const h = hosts(w);
  h.start("claude", "a", "planner");
  const input = { ...OPEN, session: "a" };
  h.announce("claude", "a", "gate_open", input);
  assert.match((await h.server("gate_open", { ...OTHER, session: "a" })).reason, /no hook has seen/, "another task");
  assert.equal((await h.server("gate_open", input)).ok, true);
  assert.match((await h.server("gate_open", input)).reason, /no hook has seen/, "used up");
  h.announce("claude", "a", "gate_open", input);
  h.announce("claude", "a", "gate_open", input);
  const twice = await Promise.all([h.server("gate_open", input), h.server("gate_open", input)]);
  assert.deepEqual(twice.map((out) => out.ok), [true, true], "the same call twice at once");
  h.announce("claude", "a", "gate_open", input);
  h.prompt("claude", "a", "go on");
  assert.match((await h.server("gate_open", input)).reason, /no hook has seen/, "left over from the last prompt");
});

test("deviation 1: two server processes that see the same print act only once", () => {
  const h = hosts(workspace());
  h.start("claude", "a", "planner");
  const input = { ...OPEN, session: "a" };
  h.announce("claude", "a", "gate_open", input);
  const port = h.store("claude");
  const seen = port.read("a");
  // Both have read the record before either takes the print.
  const process = () => provenCaller([{ ...port, read: () => seen }], createHasher(), () => ({ persona: "planner", model: "m" }))("a", { tool: "gate_open", input });
  assert.equal(process().problem, undefined);
  assert.match(process().problem ?? "", /no hook has seen/);
});

test("deviation 1: the same session id on two hosts with the same call is not certain", async () => {
  const h = hosts(workspace());
  for (const host of ["claude", "codex"] as const) {
    h.start(host, "a", "planner");
    h.announce(host, "a", "gate_open", { ...OPEN, session: "a" });
  }
  assert.match((await h.server("gate_open", { ...OPEN, session: "a" })).reason, /two hosts/);
});

test("deviation 1: defaults and unknown keys of the input do not hide a real call", async () => {
  const h = hosts(workspace());
  h.start("codex", "v", "critic");
  const out = await h.call("codex", "v", "gate_submit_review", { task: "edt-06", revision: 3, verdict: "revise", commits: {}, note: "x" });
  assert.equal(out.code, "unknown-task", `the engine answers, not the proof: ${JSON.stringify(out)}`);
});

test("deviation 1: the same task with other content is another call (review 1 F1)", async () => {
  const w = workspace();
  const h = hosts(w);
  h.start("claude", "a", "planner");
  const input = { ...OPEN, session: "a" };
  h.announce("claude", "a", "gate_open", { ...input, ui: true });
  for (const other of [input, { ...input, ui: true, plan: "docs/other.md" }, { ...input, ui: true, repos: ["repos/app"] }]) {
    assert.match((await h.server("gate_open", other)).reason, /no hook has seen/);
  }
  assert.throws(() => w.read(), /ENOENT/);
  h.start("claude", "v", "critic");
  const review = { task: "EDT-06", revision: 3, verdict: "revise", commits: {}, session: "v" };
  const finding = (evidence: string) => ({ findings: [{ location: "a.ts:1", impact: "i", evidence }] });
  h.announce("claude", "v", "gate_submit_review", { ...review, ...finding("seen") });
  assert.match((await h.server("gate_submit_review", { ...review, ...finding("swapped") })).reason, /no hook has seen/);
  assert.equal((await h.server("gate_submit_review", { ...review, ...finding("seen") })).code, "unknown-task");
});

test("deviation 1: a field of another tool does not hide a real call (review 1 F4)", async () => {
  const h = hosts(workspace());
  h.start("claude", "a", "planner");
  assert.equal((await h.call("claude", "a", "gate_open", { ...OPEN, revision: 1, to: "review", verdict: "pass" })).ok, true);
});

test("deviation 1: author and call come from the same host record (review 1 F3)", async () => {
  const w = workspace();
  const h = hosts(w, {}, ([first, gates]) => [{ ...first, onPreTool: boom }, gates]);
  h.start("claude", "s", "planner");
  const input = { ...OPEN, session: "s" };
  assert.equal(h.announce("codex", "s", "gate_open", input).allow, true, "the broken session gate lets it pass");
  assert.match((await h.server("gate_open", input)).reason, /does not hold planner on m/);
  assert.throws(() => w.read(), /ENOENT/);
});

test("deviation 1: the compared fields are the fields of the tool schemas", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shape = (type: any): unknown => {
    if (type.removeDefault) return shape(type.removeDefault());
    if (type.unwrap && !type.element) return shape(type.unwrap());
    if (type.shape) return Object.fromEntries(Object.entries(type.shape).map(([key, value]) => [key, shape(value)]));
    const item = type.element && shape(type.element);
    return typeof item === "object" ? [item] : true;
  };
  const { schemas } = hosts(workspace());
  const writes = [...schemas].filter(([name]) => name !== "gate_status");
  assert.deepEqual(Object.fromEntries(writes.map(([name, fields]) => [name, shape({ shape: fields })])), FIELDS);
});
