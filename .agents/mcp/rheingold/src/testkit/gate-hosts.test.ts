/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): the gate tools and the gates rule wired as the live lists will wire them (GAT-05), on the four hosts: `hook` runs one host event through the session gate and the gates rule, `server` calls a tool with its input parsed as the MCP server does, `call` does both.
 * @depends: features/gates/index.ts, features/session/index.ts, hosts/index.ts, infra/fakes.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import { z } from "zod";
import * as gates from "../features/gates/index.ts";
import * as session from "../features/session/index.ts";
import { fromAgy, fromCodex, runHook, type EngineDeps } from "../hosts/index.ts";
import { memoryTempStore } from "../infra/fakes.ts";
import { createHasher, createPaths } from "../infra/index.ts";
import { scopeTemp, type AgentHost, type HookRule, type Payload, type SessionPort, type Verdict } from "../kernel/index.ts";
import type { workspace } from "./gate-tasks.test.ts";

export const HOSTS: readonly AgentHost[] = ["claude", "codex", "cursor", "agy"];

type Run = (input: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = any;

/** `rules` changes the rule list, to break or remove one; `gate` replaces deps of the engine. */
export function hosts(w: ReturnType<typeof workspace>, gate: Partial<gates.GateDeps> = {}, rules: (list: HookRule[]) => HookRule[] = (list) => list) {
  const temp = memoryTempStore();
  const paths = createPaths(w.root);
  const base = w.boot();
  const listed = gates.createGateStore(w.files, paths, createHasher());
  const deps = { ...base, store: { ...base.store, sessions: listed.sessions }, ...gate };
  const store = (host: AgentHost): SessionPort => session.createSessionStore(scopeTemp(temp, createHasher(), host));
  const ports = HOSTS.map(store);
  const errors: string[] = [];
  let turns = 0;
  let said = "";

  const tools = new Map<string, Run>();
  const schemas = new Map<string, z.ZodRawShape>();
  const caller = gates.provenCaller(ports, createHasher(), (id) => session.sessionStamp(session.createRunState(), ports.map((port) => port.read(id))));
  gates.registerGateTools({ tool: (name: string, _text: string, schema: z.ZodRawShape, run: Run) => void (schemas.set(name, schema), tools.set(name, (input) => run(z.object(schema).parse(input)))) } as never, { gates: deps, session: caller });
  const server = async (name: string, input: Record<string, unknown>): Promise<Answer> => {
    const out = await tools.get(name)!(input);
    return { ...JSON.parse(out.content[0].text), isError: out.isError ?? false };
  };

  const hook = (host: AgentHost, id: string, payload: Payload): Verdict & { reason?: string } => {
    const port = store(host);
    const engine: EngineDeps = { paths, session: port, applyEdit: () => undefined, log: { error: (message) => void errors.push(message) } };
    const list = rules([session.sessionGateRule({ session: port, marker: { parse: () => undefined }, personaExists: () => true, userName: "the user" }), gates.gatesRule(deps, false, { session: port, hash: createHasher(), paths })]);
    const out = runHook(list, engine, { hook_event_name: "PreToolUse", session_id: id, ...payload }, host);
    if (out.kind === "context") said = out.text ?? "";
    return out.kind === "verdict" ? out.verdict : { allow: true };
  };

  /** A tool call in the host's own words, as its adapter hands it to the rules. */
  const native = (host: AgentHost, tool: string, input: Record<string, unknown>): Payload => {
    const files = { paths, snapshot: { before: () => undefined } };
    const full = `mcp__rheingold__${tool}`;
    if (host === "agy") {
      const args = { ServerName: "rheingold_rheingold", ToolName: tool, Arguments: input };
      return fromAgy(w.root, { hookEventName: "PreToolUse", conversationId: "x", toolCall: { name: "call_mcp_tool", args } }, files) ?? {};
    }
    return { tool_name: host === "cursor" ? `MCP:${tool}` : full, tool_input: input };
  };
  /** A file write in the host's own words. */
  const written = (host: AgentHost, path: string): Payload => {
    const files = { paths, snapshot: { before: () => undefined } };
    if (host === "codex") return fromCodex(w.root, { tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Add File: ${path}\n+x\n*** End Patch` } }, files).payloads[0];
    if (host === "agy") return fromAgy(w.root, { hookEventName: "PreToolUse", conversationId: "x", toolCall: { name: "write_to_file", args: { TargetFile: path, CodeContent: "x\n" } } }, files) ?? {};
    return { tool_name: "Write", tool_input: { file_path: path, content: "x\n" } };
  };
  /** A shell command in the host's own words, with the folder in the host's own field. */
  const shell = (host: AgentHost, command: string, folder?: string): Payload => {
    const files = { paths, snapshot: { before: () => undefined } };
    const within = (key: string) => (folder ? { [key]: folder } : {});
    if (host === "codex") return fromCodex(w.root, { tool_name: "exec_command", tool_input: { cmd: command, ...within("workdir") } }, files).payloads[0];
    if (host === "agy") return fromAgy(w.root, { hookEventName: "PreToolUse", conversationId: "x", toolCall: { name: "run_command", args: { CommandLine: command, ...within("Cwd") } } }, files) ?? {};
    if (host === "cursor") return { tool_name: "Shell", tool_input: { command, ...within("working_directory") } };
    return { tool_name: "Bash", tool_input: { command }, ...(folder ? { cwd: paths.resolve(w.root, folder) } : {}) };
  };
  /** The hook of a gate call alone. */
  const announce = (host: AgentHost, id: string, tool: string, input: Record<string, unknown>) => hook(host, id, { ...native(host, tool, input), hook_event_name: "PreToolUse", session_id: id });

  return {
    store,
    schemas,
    errors,
    server,
    announce,
    /** The session has called session_begin and persona_select. */
    start: (host: AgentHost, id: string, persona: string) => {
      store(host).patch(id, "session", "persona", persona);
      store(host).patch(id, "session", "begun", { provider: "p", model: "m" });
    },
    /** A gate call of session `id` as the host makes it: the hook, then the tool. */
    call: async (host: AgentHost, id: string, tool: string, input: Record<string, unknown>): Promise<Answer> => {
      const named = { session: id, ...input };
      const verdict = announce(host, id, tool, named);
      return verdict.allow ? server(tool, named) : { ok: false, denied: verdict.reason };
    },
    write: (host: AgentHost, id: string, path: string) => hook(host, id, { ...written(host, path), hook_event_name: "PreToolUse", session_id: id }),
    shell: (host: AgentHost, id: string, command: string, folder?: string) => hook(host, id, { ...shell(host, command, folder), hook_event_name: "PreToolUse", session_id: id }),
    cursorShell: (id: string, command: string, cwd: string) => hook("cursor", id, { hook_event_name: "beforeShellExecution", command, cwd }),
    tool: (host: AgentHost, id: string, tool_name: string, tool_input: Record<string, unknown>) => hook(host, id, { tool_name, tool_input }),
    /** What the rules say to a prompt; a permission is open until the next one. */
    prompt: (host: AgentHost, id: string, prompt: string): string => {
      (store(host) as session.SessionStore).beginTurn(id, `turn-${(turns += 1)}`);
      said = "";
      hook(host, id, { hook_event_name: "UserPromptSubmit", prompt });
      return said;
    },
    /** The file that keeps the task of a session beside the records. */
    note: (id: string) => paths.join(w.root, ".agents/gates/sessions", `${createHasher().sha1(id)}.json`),
    /** The session's own record is gone, as after a cleaned temp folder; persona and model are chosen again. */
    lose: (host: AgentHost, id: string) => scopeTemp(temp, createHasher(), host).write("session", id, "{}"),
    bound: (host: AgentHost, id: string) => store(host).read(id).gateTask
  };
}
