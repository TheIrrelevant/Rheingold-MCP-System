/*
 * ---metadata---
 * type: test
 * @description: GAT-05c, AC5: a session that lost its record is bound to its task again and told so, never let go silently; and the two real registrations of the engine (plugins/gates.ts) in the live engine and tool list, each removed and put back alone.
 * @layer: test
 * @depends: plugins.ts, testkit/gate-flow.test.ts, testkit/gate-hosts.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: takes a registration out of the live lists, existing test opened by the user 2026-12-23 for the cutover (GAT-08c)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as session from "./features/session/index.ts";
import { createConfig } from "./infra/config.ts";
import { createClock, createFs, createHasher, createLog, createPaths, createTempStore } from "./infra/index.ts";
import { scopeTemp, type Ctx, type Infra, type Payload } from "./kernel/index.ts";
import { gatesHook, gateTools, HOOK_RULES, hookEngine, hookInfra, TOOL_GROUPS } from "./plugins.ts";
import { task } from "./testkit/gate-flow.test.ts";
import { hosts } from "./testkit/gate-hosts.test.ts";
import { INPUT, roles, workspace } from "./testkit/gate-tasks.test.ts";

const reason = (verdict: { allow: boolean; reason?: string }) => (verdict.allow ? "allowed" : verdict.reason ?? "");

test("AC5: missing binding for a known active session -> visible recovery on a prompt, rules hold again", async () => {
  const t = await task();
  await t.submit();
  t.h.lose("claude", "dev");
  assert.equal(t.h.bound("claude", "dev"), undefined);
  assert.match(t.h.prompt("claude", "dev", "go on"), /record of this session was lost; it works on EDT-06 again/);
  assert.match(reason(t.h.shell("claude", "dev", "rm repos/app/a.ts")), /persona/i, "the persona has to be chosen again first");
  t.h.start("claude", "dev", "engineer");
  assert.match(reason(t.h.write("claude", "dev", t.file)), /waits for the verdict/);
  assert.equal(t.h.prompt("claude", "dev", "and now"), "", "told once");
});

test("AC5: lost in the middle of a turn -> the first write is refused with the reason, then the task's rules decide", async () => {
  const t = await task();
  for (const act of [() => t.h.write("claude", "dev", t.file), () => t.h.shell("claude", "dev", "echo x > repos/app/a.ts"), () => t.h.shell("claude", "dev", "git -C repos/app push")]) {
    t.h.lose("claude", "dev");
    t.h.start("claude", "dev", "engineer");
    assert.equal(reason(t.h.shell("claude", "dev", "git -C repos/app status")), "allowed");
    assert.match(reason(act()), /was lost; it works on EDT-06 again.*repeat the call/s);
    assert.equal(t.h.bound("claude", "dev"), "EDT-06");
  }
  assert.equal(reason(t.h.write("claude", "dev", t.file)), "allowed");
});

test("AC5: a reviewer is found by its verdict, a stranger and a done task are not", async () => {
  const t = await task();
  await t.found();
  t.h.lose("claude", "rev");
  assert.match(t.h.prompt("claude", "rev", "hi"), /works on EDT-06 again/);
  t.h.start("claude", "rev", "critic");
  assert.equal(t.h.prompt("claude", "stranger", "hi").includes("Gates"), false);
  await t.answer();
  await t.resubmit();
  await t.verdict({ verdict: "pass", rulings: [{ id: "CR-1", state: "verified" }] });
  t.h.lose("claude", "dev");
  assert.equal(t.h.prompt("claude", "dev", "hi").includes("was lost"), false);
});

test("AC5: a reviewer who only selected the task is found too (review 1 F5)", async () => {
  const t = await task();
  await t.submit();
  t.h.start("claude", "new", "critic");
  assert.equal((await t.h.call("claude", "new", "gate_open", OPEN)).ok, true);
  t.h.lose("claude", "new");
  assert.match(t.h.prompt("claude", "new", "hi"), /works on EDT-06 again/);
});

test("AC5: a note that cannot be read holds its session until it can, and no other one (review 1 F6)", async () => {
  const t = await task();
  const note = t.h.note("dev");
  const kept = readFileSync(note, "utf8");
  for (const broken of ["{", "{}", JSON.stringify({ session: "rev", task: "EDT-06" })]) {
    writeFileSync(note, broken);
    t.h.lose("claude", "dev");
    t.h.start("claude", "dev", "engineer");
    assert.match(t.h.prompt("claude", "dev", "hi"), /was bound to a task, and its record cannot be read/, broken);
    assert.match(reason(t.h.write("claude", "dev", t.file)), /changes no file until it can/, broken);
  }
  assert.equal(t.h.prompt("claude", "stranger", "hi").includes("Gates"), false);
  writeFileSync(note, kept);
  assert.match(t.h.prompt("claude", "dev", "hi"), /works on EDT-06 again/, "asked for again");
  writeFileSync(t.w.file("EDT-06"), "{");
  t.h.lose("claude", "dev");
  t.h.prompt("claude", "dev", "hi");
  t.h.start("claude", "dev", "engineer");
  assert.match(reason(t.h.write("claude", "dev", t.file)), /cannot be used/, "a broken task record holds it too");
});

test("AC5: a lost session cannot leave its task by a gate call (review 2 F15)", async () => {
  const t = await task();
  const other = { task: "EDT-07", plan: "docs/other.md", repos: ["repos/lib"], ui: false };
  t.h.lose("claude", "dev");
  t.h.start("claude", "dev", "engineer");
  assert.match((await t.h.call("claude", "dev", "gate_open", other)).denied, /works on EDT-06 again/);
  assert.equal((await t.h.call("claude", "dev", "gate_open", other)).code, "conflict");
  assert.match(readFileSync(t.h.note("dev"), "utf8"), /EDT-06/);
  writeFileSync(t.h.note("dev"), "{");
  t.h.lose("claude", "dev");
  t.h.start("claude", "dev", "engineer");
  for (let i = 0; i < 2; i += 1) assert.match((await t.h.call("claude", "dev", "gate_open", other)).denied, /cannot be read/);
  assert.equal(readFileSync(t.h.note("dev"), "utf8"), "{", "not written over");
  assert.throws(() => readFileSync(t.w.file("EDT-07")), /ENOENT/);
});

test("AC5: record and note of a session never name different tasks (review 2 F16)", async () => {
  const w = workspace();
  const h = hosts(w, { store: { ...w.boot().store, sessions: { read: () => undefined, write: () => { throw new Error("disk full"); } } } });
  h.start("claude", "s", "planner");
  assert.match((await h.call("claude", "s", "gate_open", OPEN)).warning, /could not be bound to EDT-06: disk full/);
  assert.equal(h.bound("claude", "s"), undefined);
});

type Reply = { ok: boolean; reason?: string };
/** The live lists of this process with one or both registrations of the gate engine, on a workspace with its config. */
function live() {
  process.env.HOME = mkdtempSync(join(tmpdir(), "gat05-home-"));
  const w = workspace();
  writeFileSync(join(w.root, "rheingold.config.json"), JSON.stringify({ gates: { roles } }));
  const ctx = (): Ctx => ({ config: createConfig(w.root, { RHEINGOLD_NO_CALENDAR: "1" }), paths: createPaths(w.root), clock: createClock(), hash: createHasher(), log: createLog() });
  const io = { fs: createFs(), calendar: { read: () => ({ ok: true }), sync: () => ({ ok: true }) }, load: async () => ({}) } as unknown as Infra;
  const id = `gat05-${randomUUID()}`;
  const records = session.createSessionStore(scopeTemp(createTempStore(), createHasher(), "claude"));
  records.patch(id, "session", "persona", "planner");
  records.patch(id, "session", "begun", { provider: "p", model: "m" });
  const hook = (payload: Payload) => {
    const out = hookEngine(ctx(), hookInfra(ctx(), io), ["session-gate", "gates"], "claude")({ hook_event_name: "PreToolUse", session_id: id, ...payload });
    return out.kind === "verdict" ? out.verdict : { allow: true as const };
  };
  const use = async (parts: { hook: boolean; tools: boolean }, run: (call: (name: string, input: Record<string, unknown>) => Promise<Reply | undefined>) => Promise<void>) => {
    const [rules, groups] = [[...HOOK_RULES], [...TOOL_GROUPS]];
    if (!parts.hook) HOOK_RULES.splice(HOOK_RULES.indexOf(gatesHook), 1);
    if (!parts.tools) TOOL_GROUPS.splice(TOOL_GROUPS.indexOf(gateTools), 1);
    const tools = new Map<string, (input: unknown) => Promise<{ content: Array<{ text: string }> }>>();
    const server = { tool: (name: string, _t: string, _s: unknown, handler: never) => void tools.set(name, handler) };
    try {
      for (const factory of TOOL_GROUPS.filter((group) => group === gateTools)) await factory(ctx(), io).register(server as never);
      await run(async (name, input) => {
        const named = { ...input, session: id };
        const verdict = hook({ tool_name: `mcp__rheingold__${name}`, tool_input: named });
        if (!verdict.allow || !tools.has(name)) return undefined;
        return JSON.parse((await tools.get(name)!(named)).content[0].text) as Reply;
      });
    } finally {
      HOOK_RULES.splice(0, HOOK_RULES.length, ...rules);
      TOOL_GROUPS.splice(0, TOOL_GROUPS.length, ...groups);
    }
  };
  const write = (path: string) => hook({ tool_name: "Write", tool_input: { file_path: join(w.root, path), content: "x" } });
  return { w, use, write, persona: (name: string) => records.patch(id, "session", "persona", name) };
}
const OPEN = { task: "EDT-06", plan: INPUT.plan, repos: INPUT.repos, ui: false };

test("AC5: disable tools and hook in fixture -> ordinary workspace remains usable", async () => {
  const { w, use, write } = live();
  await use({ hook: false, tools: false }, async (call) => {
    assert.equal(await call("gate_open", OPEN), undefined, "no such tool");
    for (const path of ["repos/app/a.ts", "docs/a.md"]) assert.equal(write(path).allow, true, path);
  });
  await use({ hook: false, tools: true }, async (call) => {
    assert.match((await call("gate_open", OPEN))?.reason ?? "", /no hook has seen/, "tools without the hook write nothing");
    assert.equal(write("repos/app/a.ts").allow, true);
  });
  assert.throws(() => w.read(), /ENOENT/);
  await use({ hook: true, tools: true }, async (call) => {
    assert.equal((await call("gate_open", OPEN))?.ok, true);
    assert.match(reason(write("repos/app/a.ts")), /belongs to EDT-06/);
  });
  await use({ hook: true, tools: false }, async () => assert.match(reason(write("repos/app/a.ts")), /belongs to EDT-06/, "the rules of the task hold without the tools"));
  await use({ hook: false, tools: false }, async () => assert.equal(write("repos/app/a.ts").allow, true));
  const kept = w.read();
  await use({ hook: true, tools: true }, async (call) => {
    assert.match(reason(write("repos/app/a.ts")), /belongs to EDT-06/, "back with its binding");
    assert.equal((await call("gate_open", OPEN))?.ok, true);
  });
  assert.equal(w.read(), kept);
});

test("AC5: the live lists have the gate engine once, its rule right after the session gate", () => {
  assert.deepEqual([HOOK_RULES.indexOf(gatesHook), HOOK_RULES.lastIndexOf(gatesHook), TOOL_GROUPS.filter((group) => group === gateTools).length], [1, 1, 1]);
});

test("deviation 4: the real tools open web pages themselves", async () => {
  const { w, use, persona } = live();
  await use({ hook: true, tools: true }, async (call) => {
    assert.equal((await call("gate_open", { ...OPEN, ui: true }))?.ok, true);
    persona("uxer");
    const claim = { id: "UX1", claim: "c", confidence: "HIGH", evidence: { type: "published", source: "http://example.com/a", quote: "a sentence that is long enough" } };
    const out = await call("gate_submit_ux", { task: "EDT-06", revision: 1, claims: [claim], decisions: [{ id: "D1", decision: "d", claims: ["UX1"] }] });
    // Refused by the adapter before any connection: it opens https only.
    assert.match(JSON.stringify(out), /only https pages are opened/);
  });
  assert.match(w.read(), /"gate": "planned"/);
});
