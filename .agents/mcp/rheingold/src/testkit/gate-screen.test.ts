/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests) for the screen check of a UI task (GRL-03) on the rehearsal kit: a task at its first submission with a picture taken after it (`submitted`), refusals that store nothing (`no`), a spawned child of uxer (`child`), and a task whose repo is the workspace root (`rooted`).
 * @depends: testkit/gate-rehearsal.test.ts, testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts, testkit/gate-ux.test.ts, features/session/index.ts, @rheingold/spawn
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: on the rehearsal kit, file times set by the test, a root repo (review 1)
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childPrompt } from "@rheingold/spawn";
import * as gates from "../features/gates/index.ts";
import { createChildMarker } from "../features/session/index.ts";
import { createHasher, createPaths } from "../infra/index.ts";
import { hosts } from "./gate-hosts.test.ts";
import { FOUND, play, type Play } from "./gate-rehearsal.test.ts";
import { commit, gitInit, INPUT, user, workspace } from "./gate-tasks.test.ts";
import { tools } from "./gate-tools.test.ts";
import { DATA, LINE } from "./gate-ux.test.ts";

export type Input = Record<string, unknown>;
export const SHOT = "docs/shot.png";
/** No text: a picture has zero bytes. */
export const PIXELS = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]);
export const MET = { decision: "D1", met: true, seen: "the state shows", file: SHOT };
export const CLAIMS = (ids = ["D1"]) => ({ claims: [DATA], decisions: ids.map((id) => ({ id, decision: "show the state", claims: ["UX1"] })) });
const passed: gates.RunCheck = () => ({ command: "t", output: "ok", status: "passed" });

export const UNMET = { ...MET, met: false, seen: "no state" };
export const REVISE = { verdict: "revise", findings: [FOUND] };
/** An instruction of the repository this test lies in; a missing one is an error, never a skip. */
export const instruction = (path: string) => readFileSync(join(import.meta.dirname, "../../../..", path), "utf8");

/** `shoot` writes a picture `after` milliseconds after the last submission; `no` is a refusal with this code and these words that stores nothing. */
const kit = (t: Play) => ({
  ...t,
  shoot: (after = 1000, path = SHOT, bytes: string | Buffer = PIXELS) => {
    const at = new Date(Date.parse(t.record().history.filter((e) => /submit$/.test(e.event)).at(-1)!.at) + after);
    writeFileSync(join(t.w.root, path), bytes);
    utimesSync(join(t.w.root, path), at, at);
  },
  no: async (code: string, words: RegExp[], name: string, tool: string, input: Input) => {
    const before = t.w.read();
    const out = await t.call(name, tool, { revision: t.record().revision, ...input });
    assert.equal(out.code, code, JSON.stringify(out));
    for (const word of words) assert.match(`${out.reason} | ${out.recover}`, word);
    assert.equal(t.w.read(), before, "nothing is stored");
  },
  screens: (...screens: object[]) => ({ commits: t.heads(), screens }),
  see: (view: object = MET, name = "uxer") => t.ok(name, "gate_submit_ux", { commits: t.heads(), screens: [view] }),
  judge: (input: Input = {}) => ["critic", "gate_submit_review", { verdict: "pass", commits: t.heads(), ...input }] as const,
  status: async () => (await t.call("critic", "gate_status")) as unknown as gates.TaskStatus & { code?: string }
});
type Kit = ReturnType<typeof kit>;
export const planned = (ui: boolean, run: (t: Kit) => Promise<void>) => play("claude", ui, async (t) => (assert.equal((await t.open()).ok, true), run(kit(t))));
/** At the first submission, with a picture taken after it. */
export const submitted = (run: (t: Kit, first: Input) => Promise<void>, ui = true, ids?: string[]) => planned(ui, async (t) => {
  if (ui) await t.ok("uxer", "gate_submit_ux", CLAIMS(ids));
  t.prompt("planner", "approve EDT-06");
  await t.ok("engineer", "gate_request_transition", { to: "implementing" });
  t.work();
  const first = await t.submit();
  t.shoot();
  await run(t, first);
});

/** The engine on a disk where the picture goes between the first look at it and the last one. */
export function vanishing(t: Kit): gates.GateDeps {
  const { places, ...deps } = t.w.boot();
  return { ...deps, check: passed, places: { ...places, head: (repo) => (rmSync(join(t.w.root, SHOT), { force: true }), places.head(repo)) } };
}

/** uxer as a child spawned for the task: its hooks run as in a launched process. */
export function child(t: Kit) {
  const [paths, hash] = [createPaths(t.w.root), createHasher()];
  const h = hosts(t.w, {}, () => [gates.gatesRule({ ...t.w.boot(), store: gates.createGateStore(t.w.files, paths, hash) }, true, { session: h.store("claude"), hash, paths, childTask: (prompt) => createChildMarker(true).run?.(prompt)?.task })]);
  h.start("claude", "kid", "uxer");
  const told = h.prompt("claude", "kid", childPrompt({ persona: "uxer", task: "Look", startup: "marker", provider: "codex", model: "m", taskId: "EDT-06" }));
  return { told, call: (input: Input) => h.call("claude", "kid", "gate_submit_ux", { task: "EDT-06", revision: t.record().revision, ...input }) };
}

/** A UI task in review whose repo is the workspace root; answers what uxer gets for a new picture in docs/. */
export async function rooted(): Promise<string> {
  const w = workspace();
  gitInit(w.root);
  writeFileSync(join(w.root, "docs/usage.csv"), `${LINE}\n`);
  writeFileSync(join(w.root, ".gitignore"), "repos/\n");
  commit(w.root);
  const deps = { ...w.boot(), check: passed };
  const { call } = tools(deps, Object.fromEntries(["planner", "engineer", "uxer"].map((persona) => [persona, { persona, model: "m" }])));
  const step = (persona: string, tool: string, input: Input, revision?: number) => call(tool, { task: "EDT-06", session: persona, revision, ...input });
  const ok = (out: { ok: boolean }) => assert.equal(out.ok, true, JSON.stringify(out));
  ok(await step("planner", "gate_open", { plan: INPUT.plan, repos: ["."], ui: true }));
  ok(await step("uxer", "gate_submit_ux", CLAIMS(), 1));
  ok(gates.approveTask(deps, "EDT-06", user));
  ok(await step("engineer", "gate_request_transition", { to: "implementing" }, 3));
  const head = commit(w.root);
  ok(await step("engineer", "gate_request_transition", { to: "review" }, 4));
  writeFileSync(join(w.root, SHOT), PIXELS);
  const out = await step("uxer", "gate_submit_ux", { commits: { ".": head }, screens: [MET] }, 5);
  return `${out.code} ${out.reason}`;
}
