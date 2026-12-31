/*
 * ---metadata---
 * type: test
 * @description: REL-02b AC3 across a restart, through the real MCP adapter with counted fake providers: persona, mode and task come back from the first run's log line; a follow-up line never proves a mode; a child on record is reported as itself; without provenance (no line, a persona that is gone, the id "unknown", also on an unbuilt route) the resume is refused as unknown-session with zero provider calls.
 * @depends: features/spawn/index.ts, features/spawn/logic/resume-persona.ts, @rheingold/spawn, testkit/hooks/adapters.test.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Provider } from "@rheingold/spawn";
import * as spawn from "./features/spawn/index.ts";
import { resumedOrigin } from "./features/spawn/logic/resume-persona.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { readState } from "./testkit/hooks/session-gate.test.ts";

const NOW = new Date("2026-12-22T12:00:00Z");
const UNBUILT = "| Family | Route | Cap | Since | By |\n|---|---|---|---|---|\n| GPT | cursor | - | 2027-01-10 | the user |\n";
type Call = { kind: string; prompt?: string; mode?: string };
type Line = Partial<spawn.ProviderLogEntry>;
const FIRST: Line = { runId: "c1@1", persona: "engineer", mode: "agent", first: true, task: "Build the parser" };

function memoryLog(...lines: Line[]) {
  const files = new Map<string, string>();
  const append = (p: string, m: string, line: string) => void files.set(`${p}|${m}`, (files.get(`${p}|${m}`) ?? "") + line);
  lines.forEach((l, i) => append("codex", "2026-12", spawn.toLine({ time: `2026-12-22T09:0${i}:00.000Z`, host: "mcp", persona: "engineer", model: "codex/one", provider: "codex", task: "t", status: "finished", ...l })));
  return { append, read: (p: string, m: string) => files.get(`${p}|${m}`), lines: () => spawn.parseLines([...files.values()].join("")) };
}

/** One MCP process: the real adapter over counted fake providers, with empty memory. */
function boot(calls: Call[], providerLog: ReturnType<typeof memoryLog>, personas = new Set(["engineer", "critic"]), routes?: string) {
  const provider = (id: string, prefix?: string): Provider => ({
    id,
    prefix,
    startup: "marker",
    rules: { defaultModel: `${prefix ?? ""}one`, isIncluded: () => true, paidHint: "" },
    models: async () => (calls.push({ kind: "models" }), [{ id: `${prefix ?? ""}one`, displayName: id, aliases: [] }]),
    status: async () => (calls.push({ kind: "status" }), { loggedIn: true }),
    spawn: async (r) => (calls.push({ kind: "spawn" }), { agentId: "c1", runId: "c1@1", status: "finished", modelId: r.modelId }),
    resume: async (agentId, prompt, _cwd, modelId, mode) => (calls.push({ kind: "resume", prompt, mode }), { agentId, runId: `${agentId}@2`, status: "finished", modelId })
  });
  const spawner = spawn.createChildSpawner("/ws", (id) => personas.has(id), () => routes, [provider("claude", "claude/"), provider("codex", "codex/")]);
  const stop = { path: "logs/stop.md", exists: () => false, read: () => undefined, write: () => undefined };
  const deps: spawn.SpawnDeps = { names: { userName: "the user", knowledge: "k" }, spawner, log: { append: () => undefined }, stop, now: () => NOW, providerLog };
  return {
    spawn: (persona: string, task: string, mode?: "agent" | "plan") => spawn.spawnChild(deps, { persona, task, mode, model: "codex/one" }),
    resume: (id = "c1", model?: string) => spawn.resumeChild(deps, id, "go on", model)
  };
}
const resumes = (calls: Call[]) => calls.filter((c) => c.kind === "resume");

test("AC3: lost temporary state with durable child record", async () => {
  const log = memoryLog();
  const calls: Call[] = [];
  await boot(calls, log).spawn("engineer", "Build the parser");
  const out = await boot(calls, log).resume();
  const [{ prompt = "", mode }] = resumes(calls);
  assert.deepEqual([mode, out.persona], ["agent", "engineer"]);
  assert.match(prompt, /Build the parser/);
  assert.deepEqual(log.lines().map((l) => [l.persona, l.mode, l.first]), [["engineer", "agent", true], ["engineer", "agent", undefined]]);

  const root = mkdtempSync(join(tmpdir(), "rel-02b-"));
  mkdirSync(join(root, ".agents/personas/engineer"), { recursive: true });
  writeFileSync(join(root, ".agents/personas/engineer/identity.md"), "---\nname: engineer\n---\n");
  const session_id = `rel02b-${randomUUID()}`;
  const say = () => {
    const o = handle(root, { hook_event_name: "UserPromptSubmit", session_id, prompt }, { child: true });
    return o.kind === "context" ? o.text ?? "" : "";
  };
  const lost = say();
  assert.match(lost, /engineer is locked for this child/);
  assert.doesNotMatch(lost, /SESSION PROTOCOL/, "nobody is asked for a persona");
  assert.doesNotMatch(say(), /SESSION PROTOCOL/, "hook state kept: the same marker changes nothing");
  assert.equal(readState(session_id).persona, "engineer");
});

test("AC3 negative: only the first run's line proves a mode (review 1 F1)", async () => {
  const cases: Array<[string, Line[]]> = [
    ["a follow-up after an unnamed first line", [{ ...FIRST, persona: "resume", mode: "plan", first: undefined }, { ...FIRST, runId: "c1@2", first: undefined }]],
    ["the first run is outside the window", [{ ...FIRST, runId: "c1@7", first: undefined }]],
    ["logged before the mode was", [{ ...FIRST, mode: undefined, first: undefined }]],
    ["an unknown mode", [{ ...FIRST, mode: "auto" }]]
  ];
  for (const [name, lines] of cases) {
    const calls: Call[] = [];
    await boot(calls, memoryLog(...lines)).resume();
    assert.equal(resumes(calls)[0].mode, "plan", name);
  }
  const later = memoryLog({ ...FIRST, mode: "plan" }, { ...FIRST, runId: "c1@2", first: undefined, task: "later" });
  assert.deepEqual(resumedOrigin(later, "c1", NOW), { persona: "engineer", provider: "codex", mode: "plan", task: "Build the parser" });
});

test("AC3: a child on record is reported and logged as itself, not as the log's persona (review 1 F2)", async () => {
  const calls: Call[] = [];
  const log = memoryLog(FIRST);
  const mcp = boot(calls, log);
  await mcp.spawn("critic", "Review it", "plan");
  const out = await mcp.resume();
  assert.deepEqual([out.persona, out.mode, log.lines().at(-1)?.persona], ["critic", "plan", "critic"]);
  assert.match(resumes(calls)[0].prompt ?? "", /persona=critic[\s\S]*Review it/);
});

test("AC3 negative: missing provenance -> typed refusal with zero provider calls", async () => {
  const cases: Array<[string, string, Line[], string?, string?]> = [
    ["no line", "c1", []],
    ["only an unnamed line", "c1", [{ ...FIRST, persona: "resume" }]],
    ["a persona that is gone", "c1", [{ ...FIRST, persona: "code-reviewer" }]],
    ["a run that never got an id", "unknown", [{ ...FIRST, runId: "unknown@1" }]],
    ["an unbuilt route (review 1 F4)", "c1", [], "codex/one", UNBUILT]
  ];
  for (const [name, id, lines, model, routes] of cases) {
    const calls: Call[] = [];
    const log = memoryLog(...lines);
    const out = await boot(calls, log, undefined, routes).resume(id, model);
    assert.deepEqual([out.status, out.failure?.reason, out.switchHint, calls.length], ["failed", "unknown-session", undefined, 0], name);
    assert.match(out.failure?.raw ?? "", /nothing was started[\s\S]*spawn_agent/, name);
    assert.equal(log.lines().at(-1)?.reason, "unknown-session", `${name}: the refusal is logged`);
  }
});

test("AC3 negative: two starts under one child id that disagree identify nobody after a restart (review 2 F7)", async () => {
  const cases: Array<[string, Line]> = [
    ["another persona and mode", { persona: "critic", mode: "plan", task: "Review it" }],
    ["only another mode", { mode: "plan" }],
    ["only another task", { task: "Review it" }]
  ];
  for (const [name, second] of cases) {
    const calls: Call[] = [];
    const out = await boot(calls, memoryLog(FIRST, { ...FIRST, ...second })).resume();
    assert.deepEqual([out.failure?.reason, calls.length], ["unknown-session", 0], name);
  }
  const calls: Call[] = [];
  await boot(calls, memoryLog(FIRST, FIRST)).resume();
  assert.equal(resumes(calls)[0].mode, "agent", "equal starts still prove the origin");
});

test("AC3 negative: a persona removed while the child is on record is refused too (review 1 F3)", async () => {
  const calls: Call[] = [];
  const personas = new Set(["engineer"]);
  const mcp = boot(calls, memoryLog(), personas);
  await mcp.spawn("engineer", "Build the parser");
  personas.delete("engineer");
  const before = calls.length;
  assert.equal((await mcp.resume()).failure?.reason, "unknown-session");
  assert.equal(calls.length, before);
});
