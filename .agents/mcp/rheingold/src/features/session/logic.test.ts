/*
 * ---metadata---
 * type: test
 * @description: Session feature with fakes: start gate (protocol, open tools, bare persona answer, child marker, persona lock with the first prompt), end protocol and Stop gate over a fake Git, session_begin / persona_select payloads over fake sources, the session_end gate over fake note times, and session state ownership (ADR 0007).
 * @depends: features/session/index.ts, infra/fakes.ts, infra/paths.ts
 * last-updated: 2026-12-25
 * last-model: claude-opus-5-6
 * last-change: session_begin no longer repeats MEMORY.md
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryTempStore } from "../../infra/fakes.ts";
import { createPaths } from "../../infra/paths.ts";
import * as session from "./index.ts";

const gateDeps = (): session.GateDeps => ({
  session: session.createSessionStore(memoryTempStore()),
  marker: { parse: (p) => /\[child=([a-z]+)\]/.exec(p)?.[1] },
  personaExists: (id) => ["amy", "bo"].includes(id),
  userName: "the user"
});

test("start gate: protocol, first prompt, open tools, persona answer, child marker", () => {
  const deps = gateDeps();
  assert.equal(session.onPrompt(deps, "s", "fix the bug"), session.protocol("the user"));
  assert.match(session.protocol("the user"), /the user's preferences/);
  assert.equal(session.gateTool(deps, "s", "Bash").allow, false);
  assert.equal(session.gateTool(deps, "s", "mcp__rheingold__session_begin").allow, true);
  assert.equal(session.gateTool(deps, "s", "MCP:handoff_read").allow, true);
  const answer = session.onPrompt(deps, "s", "persona: Amy") ?? "";
  assert.match(answer, /Persona amy is locked/);
  assert.match(answer, /first message was: "fix the bug"/);
  assert.equal(session.gateTool(deps, "s", "Bash").allow, true);
  assert.equal(session.onPersonaSelected(deps, "s", "ghost"), undefined);
  session.markChild(deps, "c", "[child=bo] task");
  assert.equal(deps.session.read("c").child, true);
  const child = session.onPrompt(deps, "c", "[child=bo] task") ?? "";
  assert.match(child, /Persona bo is locked/);
  assert.doesNotMatch(child, /persona_select|session_begin|masterplan/);
  assert.equal(deps.session.read("c").persona, "bo");
  assert.match(answer, /Call persona_select/);
});

test("end protocol and Stop gate over a fake Git", () => {
  const answers: Record<string, string> = {
    "rev-parse --show-toplevel": "/r\n",
    "status --porcelain": " M a.ts\n",
    "rev-parse --abbrev-ref --symbolic-full-name @{u}": "origin/main\n",
    "rev-list --count origin/main..HEAD": "0\n"
  };
  const deps: session.EndDeps = {
    session: session.createSessionStore(memoryTempStore()),
    git: { run: (_cwd, args) => answers[args.join(" ")], installHook: () => undefined },
    paths: createPaths("/"),
    exists: () => false,
    userName: "the user"
  };
  session.trackWrite(deps, "e", "/r/src/a.ts");
  assert.deepEqual(deps.session.read("e").touched, ["/r"]);
  assert.equal(session.isEndRequest("ok session end"), true);
  assert.equal(session.isEndRequest("the session end protocol"), false);
  assert.match(session.onEndRequest(deps, "e"), /add or move items the user ordered/);
  for (let i = 0; i < session.MAX_STOP_BLOCKS; i++) assert.match(session.onStop(deps, "e") ?? "", /\/r: uncommitted changes/);
  assert.equal(session.onStop(deps, "e"), undefined, "at most MAX_STOP_BLOCKS blocks");
  session.onSessionEnd(deps, "e", '{"ok": true}');
  assert.equal(deps.session.read("e").ended, true);
});

test("session_begin / persona_select payloads and the session_end gate", () => {
  const sources: session.BeginSources = {
    personas: () => ["amy"], workspaceTools: () => [], mcpServers: () => [], openHandoffs: () => [], evicted: () => undefined,
    memory: () => "MEM", preferences: () => null,
    identity: (id) => { if (id !== "amy") throw new Error(`Unknown persona: ${id}`); return "ID"; },
    personaSkills: () => ({ available: [], missing: [] }), plan: () => ({ text: "plan" }), calendar: () => ({ ok: true })
  };
  const run = session.createRunState();
  assert.throws(() => session.selectPersona(sources, run, "amy"), /Call session_begin before persona_select/);
  const begin = JSON.parse(session.beginSession(sources, run, "claude", "m1"));
  assert.equal(begin.memory, "MEM");
  // What MEMORY.md already says is not sent a second time.
  assert.deepEqual(Object.keys(begin), ["ready", "provider", "model", "next", "tools", "personas", "workspaceTools", "mcpServers", "openHandoffs", "memory", "preferences"]);
  assert.equal(begin.evicted, undefined, "no probe result: no field, no warning");
  assert.match(begin.next, /^List your tools/);
  const evicted = { count: 2, sample: ["GITHUB/Repo/node_modules", "VAULT/a.md"], more: false };
  const warned = JSON.parse(session.beginSession({ ...sources, evicted: () => evicted }, session.createRunState(), "claude", "m1"));
  assert.deepEqual(warned.evicted, evicted);
  assert.match(warned.next, /^First warn the user: 2 workspace files or folders are evicted to iCloud/);
  assert.match(begin.preferences, /USER-PREFERENCES\.md is missing/);
  assert.equal(JSON.parse(session.selectPersona(sources, run, "amy")).identity, "ID");
  assert.deepEqual(run.current(), { model: "m1", persona: "amy" });
  const now = new Date(2026, 10, 29, 12);
  const times = (dirs: Record<string, Date[]>): session.NoteTimes => ({ mtimes: (rel) => dirs[rel] ?? [] });
  assert.equal(session.sessionEnd(times({}), now).ok, false);
  assert.equal(session.sessionEnd(times({ ".agents/experience": [new Date(2026, 10, 29, 9)] }), now).ok, true);
  assert.match(session.sessionEnd(times({ ".agents/experience": [new Date(2026, 10, 29, 9)] }), now, true).reason, /handoff_write/);
});

test("session state: each key only by its owner, flat JSON kept, switchPersona writes as session", () => {
  const temp = memoryTempStore();
  const store = session.createSessionStore(temp);
  store.patch("s", "profile-lock", "profileUnlocked", true);
  store.patch("s", "modes", "mode", "agency");
  session.switchPersona({ session: store }, "s", "elizabeth");
  assert.throws(() => store.patch("s", "modes", "persona", "x"), /modes may not write persona \(owner: session\)/);
  assert.throws(() => store.patch("s", "session", "pendingSpawns", []), /owner: spawn/);
  assert.deepEqual(JSON.parse(temp.read("session", "s") ?? "{}"), { profileUnlocked: true, mode: "agency", persona: "elizabeth" });
});

test("SMF-03 3h: a RHEINGOLD_CHILD process gets no session protocol at SessionStart", () => {
  const ev = { session: "s", payload: {} };
  assert.equal(session.sessionGateRule({ ...gateDeps(), child: true }).onSessionStart?.(ev), undefined);
  assert.equal(session.sessionGateRule(gateDeps()).onSessionStart?.(ev), session.protocol("the user"));
});
