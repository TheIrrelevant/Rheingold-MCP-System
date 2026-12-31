/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): the gate tools on a fake MCP server (`call` returns the JSON body with isError) and the gates hook rule given one user prompt (`says`).
 * @depends: features/gates/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-02b)
 */
import * as gates from "../features/gates/index.ts";
import type { SessionView } from "../kernel/index.ts";

type Handler = (input: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;

/** `sessions` = what the hook's record says of each session id. */
export function tools(deps: gates.GateDeps, sessions: Record<string, { persona?: string; model?: string; problem?: string }>) {
  const handlers = new Map<string, Handler>();
  const server = { tool: (name: string, _text: string, _schema: unknown, run: Handler) => void handlers.set(name, run) };
  gates.registerGateTools(server as never, { gates: deps, session: (id) => sessions[id] ?? { problem: "the hooks hold no persona with a model for this session" } });
  return {
    names: [...handlers.keys()],
    call: async (name: string, input: Record<string, unknown>) => {
      const out = await handlers.get(name)!(input);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { ...(JSON.parse(out.content[0].text) as any), isError: out.isError ?? false };
    }
  };
}

/** What the gates rule answers to one user prompt in session s1. */
export const says = (deps: gates.GateDeps, prompt: string, state: SessionView = {}, child = false): string | undefined =>
  gates.gatesRule(deps, child).onPrompt?.({ session: "s1", payload: {}, prompt, rawPrompt: prompt, state: () => state });
