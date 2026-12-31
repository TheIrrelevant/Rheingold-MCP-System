/*
 * ---metadata---
 * type: test
 * @description: Test kit for GAT-07b: a task with its sessions (gate-flow kit), plus children whose hooks run as in a process the spawner launched, with the real prompt of the spawn package and the real marker reader. No tests of its own.
 * @depends: @rheingold/spawn, testkit/gate-flow.test.ts, features/gates/index.ts, features/session/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-07b)
 */
import { childPrompt, resumePrompt } from "@rheingold/spawn";
import * as gates from "../features/gates/index.ts";
import * as session from "../features/session/index.ts";
import { runHook } from "../hosts/index.ts";
import { createHasher, createPaths } from "../infra/index.ts";
import type { AgentHost, HookRule } from "../kernel/index.ts";
import { task } from "./gate-flow.test.ts";

export const MODEL = "codex/gpt-6.3-astra";
export const reason = (verdict: { allow: boolean; reason?: string }) => (verdict.allow ? "allowed" : verdict.reason ?? "");

export async function family() {
  let at: { host: AgentHost; child: boolean } = { host: "claude", child: false };
  /** The task each child was started for, as the spawn logs say it. */
  const started: Record<string, string> = {};
  let ready: Awaited<ReturnType<typeof task>> | undefined;
  const rules = (list: HookRule[]): HookRule[] => {
    if (!ready) return list;
    const { w, h } = ready;
    const [paths, port, marker] = [createPaths(w.root), h.store(at.host), session.createChildMarker(at.child)];
    const deps = { ...w.boot(), store: gates.createGateStore(w.files, paths, createHasher()) };
    const gate: session.GateDeps = { session: port, marker, personaExists: (id) => ["engineer", "critic", "planner"].includes(id), userName: "the user", child: at.child };
    return [
      session.sessionGateRule(gate),
      // The part of session-flow that locks the persona of a child.
      { id: "session-flow", description: "", onPrompt: (ev) => session.onPrompt(gate, ev.session, ev.prompt) },
      gates.gatesRule(deps, at.child, { session: port, hash: createHasher(), paths, childTask: (prompt) => marker.run?.(prompt)?.task, startedFor: (id) => started[id] })
    ];
  };
  const t = await task({}, rules);
  ready = t;
  const within = <T>(host: AgentHost, child: boolean, run: () => T): T => {
    at = { host, child };
    return run();
  };
  const first = (persona: string, taskId?: string, text = "Do it") => childPrompt({ persona, task: text, startup: "marker", provider: "codex", model: MODEL, taskId });
  return {
    ...t, started, first,
    again: (persona: string, taskId?: string) => resumePrompt("Go on", { persona, task: "Do it", taskId, model: MODEL }),
    /** What the hooks of a launched child do and say. */
    child: (host: AgentHost, id: string) => ({
      hears: (prompt: string) => within(host, true, () => t.h.prompt(host, id, prompt)),
      writes: (path = t.file) => within(host, true, () => reason(t.h.write(host, id, path))),
      runs: (command: string) => within(host, true, () => reason(t.h.shell(host, id, command))),
      calls: (tool: string, input: Record<string, unknown>) => within(host, true, () => t.h.call(host, id, tool, input))
    }),
    /** session_begin of a launched child, let through by the hooks. */
    begins: (host: AgentHost, id: string, input: Record<string, unknown>) => within(host, true, () => t.h.announce(host, id, "session_begin", input)),
    /** A tool call of a session of the user. */
    asks: (host: AgentHost, id: string, tool: string, input: Record<string, unknown>) => within(host, false, () => reason(t.h.announce(host, id, tool, input))),
    session: <T>(host: AgentHost, run: () => T) => within(host, false, run),
    /** A write of a sub-agent of the Agent tool, as Claude sends it: the session of its parent and an id of its own. */
    subagent: (parent: string, path = t.file) => within("claude", false, () => {
      const engine = { paths: createPaths(t.w.root), session: t.h.store("claude") as session.SessionStore, applyEdit: () => undefined, log: { error: () => undefined } };
      const out = runHook(rules([]), engine, { hook_event_name: "PreToolUse", session_id: parent, agent_id: "sub-1", agent_type: "general-purpose", tool_name: "Write", tool_input: { file_path: path, content: "x" } }, "claude");
      return out.kind === "verdict" ? reason(out.verdict) : "allowed";
    })
  };
}
