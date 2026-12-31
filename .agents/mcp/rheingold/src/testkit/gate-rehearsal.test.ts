/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): one task played on one host as it will be live (GAT-08a): the two real registrations in the live lists, the adapter of the host, a new rule engine per event as a hook process has it, session records in the temp folder, real git and real checks. Prompts, tool calls and Cursor's own shell event come in the words of each host. Home and temp folder are its own and go at the end. Works whether the live lists already hold the engine or not.
 * @depends: plugins.ts, hosts/index.ts, features/session/index.ts, testkit/gate-tasks.test.ts, testkit/gate-ux.test.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { TaskRecord } from "../features/gates/index.ts";
import * as session from "../features/session/index.ts";
import { createEditSnapshot, fromAgy, runCodex } from "../hosts/index.ts";
import { createConfig } from "../infra/config.ts";
import { createClock, createFileAt, createFs, createHasher, createLog, createPaths, createTempStore } from "../infra/index.ts";
import { scopeTemp, type AgentHost, type Ctx, type HostDeps, type Infra, type Outcome, type Payload } from "../kernel/index.ts";
import { gatesHook, gateTools, HOOK_RULES, hookEngine, hookInfra, TOOL_GROUPS } from "../plugins.ts";
import { commit, INPUT, roles, workspace } from "./gate-tasks.test.ts";
import { DATA, DECISION, GUESS, LINE, PUBLISHED, RULE } from "./gate-ux.test.ts";

type Input = Record<string, unknown>;
export type Reply = { ok: boolean; code?: string; reason?: string; denied?: string; [key: string]: unknown };
type Tool = (input: unknown) => Promise<{ content: Array<{ text: string }> }>;
export const HOSTS: readonly AgentHost[] = ["claude", "codex", "cursor", "agy"];
export const FOUND = { location: "src/a.ts:1", impact: "a stale plan starts", evidence: "line 1 compares nothing" };

/** Home and temp folder of one test; `back` gives the old ones back and removes what was made. */
function apart(): { back: () => void } {
  const [home, temp] = [process.env.HOME, process.env.TMPDIR];
  const own = mkdtempSync(join(tmpdir(), "gat08-"));
  for (const dir of ["home", "tmp"]) mkdirSync(join(own, dir));
  Object.assign(process.env, { HOME: join(own, "home"), TMPDIR: join(own, "tmp") });
  const set = (name: string, value: string | undefined) => void (value === undefined ? delete process.env[name] : (process.env[name] = value));
  return { back: () => (set("HOME", home), set("TMPDIR", temp), rmSync(own, { recursive: true, force: true })) };
}

function rehearsal(host: AgentHost, ui: boolean) {
  const w = workspace();
  writeFileSync(join(w.root, "docs/usage.csv"), `date,event,count\n${LINE}\n`);
  writeFileSync(join(w.root, "docs/guideline.md"), `# Heuristics\n\n${RULE}, within reasonable time.\n`);
  for (const repo of INPUT.repos) commit(join(w.root, repo));
  /** The check of a repo fails while this file is there. */
  const broken = join(w.root, "broken");
  const check = { command: [process.execPath, "-e", `if (require("node:fs").existsSync(${JSON.stringify(broken)})) { console.log("broken"); process.exit(1); } console.log("fine")`], minutes: 1 };
  writeFileSync(join(w.root, "rheingold.config.json"), JSON.stringify({ gates: { roles, checks: Object.fromEntries(INPUT.repos.map((repo) => [repo, check])) }, node: process.execPath }));

  const paths = createPaths(w.root);
  const ctx = (): Ctx => ({ config: createConfig(w.root, { RHEINGOLD_NO_CALENDAR: "1" }), paths, clock: createClock(), hash: createHasher(), log: createLog() });
  const io = { fs: createFs(), calendar: { read: () => ({ ok: true }), sync: () => ({ ok: true }) }, load: async () => ({}) } as unknown as Infra;
  const deps = (): HostDeps => ({ paths, snapshot: createEditSnapshot(createFs()), fileAt: createFileAt() });
  const temp = () => scopeTemp(createTempStore(), createHasher(), host);

  const kept = [[...HOOK_RULES], [...TOOL_GROUPS]] as const;
  /** Which of the two registrations stand in the live lists. */
  const parts = ({ hook, tools }: { hook: boolean; tools: boolean }) => {
    const [rules, groups] = [kept[0].filter((rule) => rule !== gatesHook), kept[1].filter((group) => group !== gateTools)];
    HOOK_RULES.splice(0, HOOK_RULES.length, rules[0], ...(hook ? [gatesHook] : []), ...rules.slice(1));
    TOOL_GROUPS.splice(0, TOOL_GROUPS.length, ...groups, ...(tools ? [gateTools] : []));
  };

  const ids = new Map<string, string>();
  /** session_begin and persona_select of a session; `again` keeps its id. */
  const start = (name: string, persona = name, again = false) => {
    if (!again) ids.set(name, `gat08-${host}-${randomUUID()}`);
    const records = session.createSessionStore(temp());
    records.patch(ids.get(name)!, "session", "persona", persona);
    records.patch(ids.get(name)!, "session", "begun", { provider: "p", model: "m" });
  };
  const engine = (payload: Payload, phase?: "check" | "effects"): Outcome => hookEngine(ctx(), hookInfra(ctx(), io), ["session-gate", "gates"], host)(payload, phase);
  /** One event as the host sends it, through its adapter, as hook.ts hands it on. */
  const event = (name: string, event: "prompt" | "tool" | "shell", more: Input): Outcome => {
    const id = ids.get(name)!;
    if (host === "agy") {
      const raw = event === "prompt" ? { hookEventName: "PreInvocation", lastUserInput: more.prompt } : { hookEventName: "PreToolUse", toolCall: { name: more.tool_name, args: more.tool_input } };
      return engine(fromAgy(w.root, { ...raw, conversationId: id, workspacePaths: [w.root] }, deps()) ?? assert.fail("agy's event is not read"));
    }
    if (host === "cursor") return engine({ hook_event_name: { prompt: "beforeSubmitPrompt", tool: "preToolUse", shell: "beforeShellExecution" }[event], conversation_id: id, cwd: w.root, ...more });
    const raw = { hook_event_name: event === "prompt" ? "UserPromptSubmit" : "PreToolUse", session_id: id, cwd: w.root, ...more };
    if (host === "codex") return runCodex(w.root, raw, deps(), engine);
    return engine(raw);
  };
  const refusal = (out: Outcome): string | undefined => (out.kind === "verdict" && !out.verdict.allow ? out.verdict.reason : undefined);
  /** A tool call; the reason when it is refused. */
  const before = (name: string, tool: string, input: Input): string | undefined => refusal(event(name, "tool", { tool_name: tool, tool_input: input }));

  let server = new Map<string, Tool>();
  /** The tools as a server that starts now has them. */
  const connect = async () => {
    server = new Map();
    const tool = (name: string, _text: string, schema: z.ZodRawShape, run: Tool) => void server.set(name, (input) => run(z.object(schema).parse(input)));
    for (const factory of TOOL_GROUPS.filter((group) => group === gateTools)) await factory(ctx(), io).register({ tool } as never);
  };
  const record = () => JSON.parse(w.read()) as TaskRecord;
  const call = async (name: string, tool: string, input: Input = {}): Promise<Reply> => {
    const named = { task: "EDT-06", ...input, ...(tool === "gate_status" ? {} : { session: ids.get(name) }) };
    const denied = host === "agy"
      ? before(name, "call_mcp_tool", { ServerName: "rheingold_rheingold", ToolName: tool, Arguments: named })
      : before(name, host === "cursor" ? `MCP:${tool}` : `mcp__rheingold__${tool}`, named);
    if (denied) return { ok: false, denied };
    const run = server.get(tool);
    return run ? (JSON.parse((await run(named)).content[0].text) as Reply) : { ok: false, code: "no-such-tool" };
  };
  /** A call for the revision there is; it has to be taken. */
  const ok = async (name: string, tool: string, input: Input = {}): Promise<Reply> => {
    const out = await call(name, tool, { revision: record().revision, ...input });
    assert.equal(out.ok, true, `${host} ${name} ${tool}: ${JSON.stringify(out)}`);
    return out;
  };
  const heads = () => Object.fromEntries(INPUT.repos.map((repo) => [repo, w.boot().places.head(repo)!]));
  const file = "repos/app/src/a.ts";
  const shell = (name: string, command: string): string | undefined => {
    if (host === "codex") return before(name, "exec_command", { cmd: command });
    if (host === "agy") return before(name, "run_command", { CommandLine: command });
    const refused = before(name, { claude: "Bash", cursor: "Shell" }[host as "claude"], { command });
    // Cursor asks twice; both say the same.
    if (host === "cursor") assert.equal(refusal(event(name, "shell", { command })), refused);
    return refused;
  };

  parts({ hook: true, tools: true });
  for (const persona of ["planner", "uxer", "engineer", "critic"]) start(persona);
  return {
    w, broken, parts, start, connect, record, call, ok, heads,
    /** What the rules say to a prompt of the user. */
    prompt: (name: string, prompt: string): string => {
      const out = event(name, "prompt", { prompt });
      return out.kind === "context" ? out.text ?? "" : "";
    },
    /** A file write in the host's own words; the reason when it is refused. */
    write: (name: string, path = file): string | undefined => {
      const full = join(w.root, path);
      if (host === "codex") return before(name, "apply_patch", { command: `*** Begin Patch\n*** Add File: ${full}\n+x\n*** End Patch` });
      if (host === "agy") return before(name, "write_to_file", { TargetFile: full, CodeContent: "x\n" });
      return before(name, "Write", { file_path: full, content: "x\n" });
    },
    /** A shell command in the host's own words; the reason when it is refused. */
    shell,
    push: (name: string) => shell(name, `git -C ${join(w.root, "repos/app")} push`),
    /** The temp folder was cleaned: every session lost its record. */
    forget: () => ids.forEach((id) => temp().write("session", id, "{}")),
    ux: () => ok("uxer", "gate_submit_ux", { claims: [DATA, PUBLISHED, GUESS], decisions: [DECISION] }),
    open: () => call("planner", "gate_open", { plan: INPUT.plan, repos: INPUT.repos, ui }),
    /** The developer commits; returns the commit. */
    work: () => commit(join(w.root, "repos/app")),
    submit: () => ok("engineer", "gate_request_transition", { to: "review" }),
    /** uxer sees the built screen on the submitted commits. */
    look: () => {
      writeFileSync(join(w.root, "docs/shot.png"), randomUUID());
      return ok("uxer", "gate_submit_ux", { commits: heads(), screens: [{ decision: "D1", met: true, seen: "the state shows", file: "docs/shot.png" }] });
    },
    verdict: (input: Input, name = "critic") => ok(name, "gate_submit_review", { commits: heads(), ...input })
  };
}

export type Play = ReturnType<typeof rehearsal>;
/** The task of one test; lists, home and temp folder are as before when it ends. */
export const play = async (host: AgentHost, ui: boolean, run: (t: Play) => Promise<void>) => {
  const lists = [[...HOOK_RULES], [...TOOL_GROUPS]] as const;
  const { back } = apart();
  try {
    const t = rehearsal(host, ui);
    await t.connect();
    await run(t);
  } finally {
    HOOK_RULES.splice(0, HOOK_RULES.length, ...lists[0]);
    TOOL_GROUPS.splice(0, TOOL_GROUPS.length, ...lists[1]);
    back();
  }
};
/** From the plan to the first verdict: CR-1 is open. */
export const reviewed = async (t: Play, ui = false) => {
  assert.equal((await t.open()).ok, true);
  if (ui) await t.ux();
  assert.match(t.prompt("planner", "approve EDT-06"), /EDT-06 is approved/);
  await t.ok("engineer", "gate_request_transition", { to: "implementing" });
  t.work();
  await t.submit();
  if (ui) await t.look();
  await t.verdict({ verdict: "revise", findings: [FOUND] });
};
export const answered = async (t: Play) => {
  await t.ok("engineer", "gate_submit_fix", { fixes: [{ id: "CR-1", commit: t.work() }] });
  await t.submit();
};
export const PASS = { verdict: "pass", rulings: [{ id: "CR-1", state: "verified" }] };
