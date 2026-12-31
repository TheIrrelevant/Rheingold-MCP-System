/*
 * ---metadata---
 * type: test
 * @description: Spawn guard (ADR 0018 points 4 and 7, SMF-03 3g): shell spawns of agy, credential commands with the three allowed status forms, child-only tools on every host's tool name, the switch sentence (natural and the switchSentence form), the route-table edit check and the shell check, and the switch log line.
 * @depends: features/spawn/index.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: no guard for Pi, the program is gone (PIR-02)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as spawn from "./index.ts";

test("shell spawn: agy -p / --print / --prompt are denied, other agy calls pass", () => {
  for (const cmd of ["agy -p hi", "agy --print hi", "agy --prompt hi", "agy --prompt=hi", "env RHEINGOLD_CHILD=1 agy -p x", "ls && agy -p x"]) {
    assert.ok(spawn.shellSpawn(cmd), cmd);
  }
  for (const cmd of ["agy models", "agy usage --json", "agy login --status", "git commit -m 'agy -p later'", "cat <<EOF\nagy -p x\nEOF"]) {
    assert.equal(spawn.shellSpawn(cmd), undefined, cmd);
  }
});

test("credential: logins and printed keys are denied, the three status forms pass", () => {
  for (const cmd of ["agy login", "codex login", "codex login --api-key x", "claude auth login", "claude setup-token", "ls && agy login"]) {
    assert.ok(spawn.credentialCommand(cmd), cmd);
  }
  for (const cmd of ["agy login --status", "codex login status", "claude auth status", "git commit -m 'agy login'", "cat <<EOF\ncodex login\nEOF", "codex exec --help"]) {
    assert.equal(spawn.credentialCommand(cmd), undefined, cmd);
  }
  assert.match(spawn.credentialReason("agy login"), /"!"/);
});

test("child tools: spawn, resume, handoff and session end are denied only in a child, on every host name form", () => {
  for (const tool of ["mcp__rheingold__spawn_agent", "mcp__rheingold__spawn_resume", "mcp__rheingold__handoff_write", "mcp__rheingold__session_end", "MCP:session_end", "spawn_agent"]) {
    assert.equal(spawn.childToolVerdict(tool, true).allow, false, tool);
    assert.equal(spawn.childToolVerdict(tool, false).allow, true, tool);
  }
  for (const tool of ["mcp__rheingold__spawn_models", "mcp__rheingold__handoff_read", "mcp__rheingold__spawn_log", "Read"]) {
    assert.equal(spawn.childToolVerdict(tool, true).allow, true, tool);
  }
});

test("switch sentence: family then route, natural Turkish and the switchSentence form", () => {
  assert.deepEqual(spawn.parseSwitch("GPT'yi OpenRouter ile baslat, tavan 5 dolar"), { family: "GPT", route: "openrouter" });
  // The e.g. part of switchSentence(family, route) in @rheingold/spawn routes.ts.
  for (const [family, route] of [["Claude", "claude"], ["GPT", "codex"], ["Gemini", "google"]] as const) {
    assert.deepEqual(spawn.parseSwitch(`the user switches with one sentence naming the family and the route, e.g. "${family} -> ${route}".`), { family, route });
  }
  assert.equal(spawn.parseSwitch("gemini testlerini yaz"), undefined);
  assert.equal(spawn.parseSwitch("codex ile GPT"), undefined);
  for (const gone of ["Free -> openrouter", "GPT -> pi"]) assert.equal(spawn.parseSwitch(gone), undefined, `PIR-01: ${gone}`);
});

const BEFORE = ["---", "last-updated: 2026-12-19", "---", "| Family | Route | Cap |", "|---|---|---|", "| Claude | claude | - |", "| GPT | codex | - |"].join("\n");
const FILE = "/w/.agents/spawn-routes.md";
const moved = BEFORE.replace("| GPT | codex | - |", "| GPT | openrouter | 20 |").replace("2026-12-19", "2026-12-20");

test("route edit: only the approved family's row may change, to the approved route, never in a child", () => {
  const ok = spawn.checkRouteEdit(FILE, BEFORE, moved, { family: "GPT", route: "openrouter" }, false);
  assert.deepEqual(ok, { allow: true, old: "| GPT | codex | - |", next: "| GPT | openrouter | 20 |" });
  assert.equal(spawn.checkRouteEdit(FILE, BEFORE, moved, undefined, false).allow, false);
  assert.equal(spawn.checkRouteEdit(FILE, BEFORE, moved, { family: "GPT", route: "openrouter" }, true).allow, false);
  assert.equal(spawn.checkRouteEdit(FILE, BEFORE, moved, { family: "Claude", route: "openrouter" }, false).allow, false);
  assert.equal(spawn.checkRouteEdit(FILE, BEFORE, moved, { family: "GPT", route: "cursor" }, false).allow, false);
  const two = moved.replace("| Claude | claude | - |", "| Claude | openrouter | - |");
  assert.equal(spawn.checkRouteEdit(FILE, BEFORE, two, { family: "GPT", route: "openrouter" }, false).allow, false);
  assert.equal(spawn.checkRouteEdit(FILE, BEFORE, `${moved}\n| Extra | x | - |`, { family: "GPT", route: "openrouter" }, false).allow, false);
  assert.equal(spawn.checkRouteEdit(FILE, BEFORE, undefined, { family: "GPT", route: "openrouter" }, false).allow, false);
  assert.equal(spawn.checkRouteEdit("/w/other.md", BEFORE, moved, undefined, true).allow, true);
});

test("route shell: reads pass, any shell write of the table is denied", () => {
  for (const cmd of ["cat .agents/spawn-routes.md", "sed -n 1,5p .agents/spawn-routes.md", "grep GPT .agents/spawn-routes.md | head", "git commit -m 'route table'"]) {
    assert.equal(spawn.routeShellVerdict(cmd).allow, true, cmd);
  }
  for (const cmd of ["sed -i '' s/codex/cursor/ .agents/spawn-routes.md", "echo x > .agents/spawn-routes.md", "printf x >> /w/.agents/spawn-routes.md", "tee .agents/spawn-routes.md", "python3 -c \"open('.agents/spawn-routes.md','w')\"", "mv /tmp/x .agents/spawn-routes.md"]) {
    assert.equal(spawn.routeShellVerdict(cmd).allow, false, cmd);
  }
});

test("switch log line: time, session, host, family, route, old and new row", () => {
  const line = spawn.switchLine(new Date("2026-12-19T12:00:00Z"), "s1", "claude", { family: "GPT", route: "openrouter" }, { allow: true, old: "| GPT | codex | - |", next: "| GPT | openrouter | 20 |" });
  assert.deepEqual(JSON.parse(line), { time: "2026-12-19T12:00:00.000Z", session: "s1", host: "claude", family: "GPT", route: "openrouter", old: "| GPT | codex | - |", new: "| GPT | openrouter | 20 |" });
  assert.ok(line.endsWith("\n"));
});
