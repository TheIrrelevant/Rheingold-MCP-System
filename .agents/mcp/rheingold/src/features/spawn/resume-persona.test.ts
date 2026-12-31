/*
 * ---metadata---
 * type: test
 * @description: SWP-04 deviation 1: a spawn_resume run is logged with the persona of the child it continues (the oldest non-resume line of that agent in the provider logs), so G8 can match a resumed code-reviewer run; controls: no spawn line, a line outside the 62-day window, another agent's line, and resume lines alone all stay "resume".
 * @depends: features/spawn/index.ts, features/spawn/logic/resume-persona.ts
 * last-updated: 2026-12-20
 * last-model: claude-opus-5-5
 * last-change: a failed resume stamped "resume" keeps the child's persona (SWP-04 review 1 F1)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as spawn from "./index.ts";
import { resumedPersona } from "./logic/resume-persona.ts";

const NOW = new Date("2026-12-20T15:00:00Z");
const line = (persona: string, runId: string, time = "2026-12-20T14:30:00.000Z") =>
  JSON.stringify({ time, host: "mcp", persona, runId, family: "gpt", model: "codex/gpt-6.3-astra", provider: "codex", task: "t", status: "finished" });

function store(files: Record<string, string[]> = {}) {
  const data = new Map(Object.entries(files).map(([k, v]) => [k, v.join("\n")]));
  return {
    append: (provider: string, month: string, text: string) => data.set(`${provider}|${month}`, [data.get(`${provider}|${month}`), text].filter(Boolean).join("\n")),
    read: (provider: string, month: string) => data.get(`${provider}|${month}`),
    lines: (provider: string, month: string) => (data.get(`${provider}|${month}`) ?? "").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  };
}

test("SWP-04 deviation 1: the resumed child's persona comes from its first spawn line", () => {
  const s = store({ "codex|2026-12": [line("code-reviewer", "a1@1", "2026-12-20T14:30:00.000Z"), line("resume", "a1@2", "2026-12-20T14:46:00.000Z")] });
  assert.equal(resumedPersona(s, "a1", NOW), "code-reviewer");
});

test("SWP-04 deviation 1: a child spawned last month is found across the month boundary", () => {
  const s = store({ "google|2026-11": [line("code-reviewer", "g7@1", "2026-11-28T09:00:00.000Z")] });
  assert.equal(resumedPersona(s, "g7", NOW), "code-reviewer");
});

test("SWP-04 deviation 1 controls: no spawn line, outside the window, another agent, resume lines only", () => {
  assert.equal(resumedPersona(undefined, "a1", NOW), "resume");
  assert.equal(resumedPersona(store(), "a1", NOW), "resume");
  assert.equal(resumedPersona(store({ "codex|2026-09": [line("code-reviewer", "a1@1", "2026-09-01T09:00:00.000Z")] }), "a1", NOW), "resume");
  assert.equal(resumedPersona(store({ "codex|2026-12": [line("code-reviewer", "a10@1")] }), "a1", NOW), "resume");
  assert.equal(resumedPersona(store({ "codex|2026-12": [line("resume", "a1@2")] }), "a1", NOW), "resume");
});

test("SWP-04 deviation 1: resumeChild writes the child's persona on the provider log line and in the table", async () => {
  const log = store({ "codex|2026-12": [line("code-reviewer", "a1@1")] });
  const rows: string[] = [];
  const spawner: spawn.Spawner = {
    spawn: async () => ({ status: "finished" }),
    resume: async () => ({ agentId: "a1", runId: "a1@3", modelId: "codex/gpt-6.3-astra", provider: "codex", status: "finished", chargedCents: 0 }),
    models: async () => [],
    status: async () => ({ loggedIn: true })
  };
  const stop = { path: "logs/stop.md", exists: () => false, read: () => undefined, write: () => undefined };
  const names = { userName: "the user", knowledge: "knowledge" };
  await spawn.resumeChild({ names, spawner, log: { append: (_h: string, row: string) => rows.push(row) }, stop, now: () => NOW, providerLog: log }, "a1", "review 2", "codex/gpt-6.3-astra");
  const last = log.lines("codex", "2026-12").at(-1);
  assert.equal(last.runId, "a1@3");
  assert.equal(last.persona, "code-reviewer");
  assert.match(rows[0], /\| code-reviewer \| review 2 \|/);
});

test("SWP-04 review 1 F1: a failed resume stamped \"resume\" by the spawner (route or login failure) is still logged as the child's persona", async () => {
  const log = store({ "google|2026-12": [line("code-reviewer", "g1@1")] });
  const rows: string[] = [];
  const spawner: spawn.Spawner = {
    spawn: async () => ({ status: "finished" }),
    // external.ts failed(route, "resume", ...) on an unresolved route or a missing login
    resume: async () => ({ status: "failed", persona: "resume", modelId: "gemini/gemini-helium-high", provider: "google", failure: { reason: "login-missing", raw: "No credentials for google" } }),
    models: async () => [],
    status: async () => ({ loggedIn: false })
  };
  const stop = { path: "logs/stop.md", exists: () => false, read: () => undefined, write: () => undefined };
  const names = { userName: "the user", knowledge: "knowledge" };
  const out = await spawn.resumeChild({ names, spawner, log: { append: (_h: string, row: string) => rows.push(row) }, stop, now: () => NOW, providerLog: log }, "g1", "review 2", "gemini/gemini-helium-high");
  assert.equal(out.persona, "code-reviewer");
  assert.equal(log.lines("google", "2026-12").at(-1).persona, "code-reviewer");
  assert.match(rows[0], /\| code-reviewer \| review 2 \|/);
});
