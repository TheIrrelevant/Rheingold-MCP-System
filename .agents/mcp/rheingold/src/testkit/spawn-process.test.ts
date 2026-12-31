/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): one MCP process for spawn and resume tests, the real child spawner adapter over counted fake providers (codex, google, claude with its real alias catalog), an in-memory provider log and Claude usage snapshots.
 * @depends: features/spawn/index.ts, @rheingold/spawn, @rheingold/spawn/claude
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import type { Provider } from "@rheingold/spawn";
import { CLAUDE_MODELS } from "@rheingold/spawn/claude";
import * as spawn from "../features/spawn/index.ts";

export const NOW = new Date("2026-12-22T12:00:00Z");
export const SECONDS = NOW.getTime() / 1000;
export const RESET = "2026-12-24T10:00:00.000Z";
export const HAIKU = "claude/claude-haiku-5-5";
export type Line = Partial<spawn.ProviderLogEntry>;
export const usage = (weekly: unknown, age = 30, resets: number | undefined = Date.parse(RESET) / 1000) =>
  JSON.stringify({ at: SECONDS - age, rate_limits: { seven_day: { used_percentage: weekly, resets_at: resets } } });

export function memoryLog(provider = "claude", ...lines: Line[]) {
  const files = new Map<string, string>();
  const append = (p: string, m: string, line: string) => void files.set(`${p}|${m}`, (files.get(`${p}|${m}`) ?? "") + line);
  lines.forEach((l, i) => append(provider, "2026-12", spawn.toLine({ time: `2026-12-22T09:0${i}:00.000Z`, host: "mcp", persona: "engineer", runId: "c1@1", model: HAIKU, provider, task: "t", status: "finished", mode: "agent", first: true, ...l })));
  return { append, read: (p: string, m: string) => files.get(`${p}|${m}`), lines: () => spawn.parseLines([...files.values()].join("")) };
}

/** One MCP process (codex and google report another id than asked, as Claude does): the real adapter over counted fake providers, with empty memory. */
export function boot(providerLog: ReturnType<typeof memoryLog>, snapshot: string | null = usage(40), routes?: string, live = () => snapshot) {
  const calls: Array<{ kind: string; provider: string; model?: string }> = [];
  const rows: string[] = [];
  const provider = (id: string, prefix: string | undefined, catalog: string[], ran: (m: string) => string): Provider => ({
    id,
    prefix,
    startup: "marker",
    rules: { defaultModel: catalog[0], isIncluded: () => true, paidHint: "" },
    models: async () => (calls.push({ kind: "models", provider: id }), catalog.map((m) => ({ id: m, displayName: m, aliases: [] }))),
    status: async () => (calls.push({ kind: "status", provider: id }), { loggedIn: true }),
    spawn: async (r) => (calls.push({ kind: "spawn", provider: id, model: r.modelId }), { agentId: "c1", runId: "c1@1", status: "finished", modelId: ran(r.modelId) }),
    resume: async (agentId, _p, _c, modelId) => (calls.push({ kind: "resume", provider: id, model: modelId }), { agentId, runId: `${agentId}@2`, status: "finished", modelId: ran(modelId) })
  });
  const providers = [
    provider("codex", "codex/", ["codex/one", "codex/two"], (m) => `${m}-2026-12`),
    provider("google", "gemini/", ["gemini/gemini-4-neon-low"], (m) => `${m}-001`),
    provider("claude", "claude/", CLAUDE_MODELS.map((m) => m.id), (m) => (m === "claude/haiku" ? HAIKU : m))
  ];
  const spawner = spawn.createChildSpawner("/ws", (id) => ["engineer", "critic"].includes(id), () => routes, providers);
  const stop = { path: "logs/stop.md", exists: () => false, read: () => undefined, write: () => undefined };
  const deps: spawn.SpawnDeps = { names: { userName: "the user", knowledge: "k" }, spawner, log: { append: (_h, row) => void rows.push(row) }, stop, now: () => NOW, providerLog, usage: { read: () => live() ?? undefined } };
  return {
    calls,
    rows,
    ran: () => calls.filter((c) => c.kind === "spawn" || c.kind === "resume"),
    spawn: (model: string, persona = "engineer") => spawn.spawnChild(deps, { persona, task: "Build the parser", model }),
    resume: (id = "c1", model?: string) => spawn.resumeChild(deps, id, "go on", model)
  };
}
