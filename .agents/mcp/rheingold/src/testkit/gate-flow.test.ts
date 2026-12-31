/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): one task EDT-06 taken through the real tools and prompts on Claude, up to implementing by session "dev" (root); `submit` sends it to review, `found` gets one finding from session "rev" (critic), `answer` fixes it and submits again.
 * @depends: testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: prepare, files of the base commit (GAT-05c)
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import type { TaskRecord } from "../features/gates/index.ts";
import { hosts } from "./gate-hosts.test.ts";
import { commit, INPUT, workspace } from "./gate-tasks.test.ts";

export async function task(over: Parameters<typeof hosts>[1] = {}, rules?: Parameters<typeof hosts>[2], prepare?: (root: string) => void) {
  const w = workspace();
  prepare?.(w.root);
  for (const repo of INPUT.repos) commit(join(w.root, repo));
  const h = hosts(w, { check: () => ({ command: "t", output: "ok", status: "passed" }), ...over }, rules);
  const record = () => JSON.parse(w.read()) as TaskRecord;
  const call = async (id: string, tool: string, input: Record<string, unknown>) => {
    const out = await h.call("claude", id, tool, { task: "EDT-06", revision: record().revision, ...input });
    assert.equal(out.ok, true, JSON.stringify(out));
    return out;
  };
  for (const [id, persona] of [["plan", "planner"], ["dev", "engineer"], ["rev", "critic"]]) h.start("claude", id, persona);
  assert.equal((await h.call("claude", "plan", "gate_open", { task: "EDT-06", plan: INPUT.plan, repos: INPUT.repos, ui: false })).ok, true);
  h.prompt("claude", "plan", "approve EDT-06");
  await call("dev", "gate_request_transition", { to: "implementing" });
  const heads = () => Object.fromEntries(INPUT.repos.map((repo) => [repo, w.boot().places.head(repo)!]));
  const submit = async () => {
    commit(join(w.root, "repos/app"));
    await call("dev", "gate_request_transition", { to: "review" });
  };
  const verdict = (input: Record<string, unknown>) => call("rev", "gate_submit_review", { verdict: "revise", commits: heads(), ...input });
  return {
    w, h, record, submit, verdict,
    file: join(w.root, "repos/app/src/a.ts"),
    found: async () => {
      await submit();
      await verdict({ findings: [{ location: "src/a.ts:1", impact: "i", evidence: "e" }] });
    },
    answer: async () => {
      const fixed = commit(join(w.root, "repos/app"));
      await call("dev", "gate_submit_fix", { fixes: [{ id: "CR-1", commit: fixed }] });
    },
    resubmit: () => call("dev", "gate_request_transition", { to: "review" })
  };
}
