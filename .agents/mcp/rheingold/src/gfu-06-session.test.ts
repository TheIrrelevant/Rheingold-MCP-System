/*
 * ---metadata---
 * type: test
 * @description: GFU-06: before a persona only a closed list of rheingold tools is open, on the four hosts (AC3); while rheingold.config.json is there and cannot be read only the config itself and .agents are written (AC4). Fixture workspaces only.
 * @layer: test
 * @depends: plugins.ts, infra/index.ts, infra/config.ts, testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-06)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createConfig } from "./infra/config.ts";
import { createCalendarBridge, createClock, createFs, createHasher, createLog, createPaths } from "./infra/index.ts";
import { hookEngine, hookInfra } from "./plugins.ts";
import { hosts, HOSTS } from "./testkit/gate-hosts.test.ts";
import { workspace } from "./testkit/gate-tasks.test.ts";

const OPEN = ["session_begin", "persona_select", "handoff_read", "experience_search", "calendar_read", "tool_info", "spawn_models", "spawn_status", "spawn_log", "gate_status", "agency_brands", "ideas_catalog", "money_catalog"];
const SHUT = ["dw_git", "dw_edit", "dw_view", "spawn_agent", "spawn_resume", "comfy_generate", "handoff_write", "experience_add", "plan_calendar_sync", "session_end", "gate_open", "gate_submit_review", "agency_open", "a_new_tool", "handoff_read_all"];

test("AC3: a closed list opens the session", () => {
  const h = hosts(workspace());
  for (const host of HOSTS) {
    for (const tool of OPEN) assert.equal(h.announce(host, "fresh", tool, {}).allow, true, `${host} ${tool}`);
    // Review 2, CR-5: names around an open one.
    for (const tool of ["_session_begin", "-gate_status", "1_gate_status", "dw_git__rheingold__session_begin", "x_rheingold_session_begin", "session_begin_", "Gate_Status", "GATE_STATUS"]) assert.equal(h.announce(host, "fresh", tool, {}).allow, false, `${host} ${tool}`);
    for (const tool of SHUT) assert.match(h.announce(host, "fresh", tool, {}).reason ?? "", /^Session protocol first|no persona on record/, `${host} ${tool}`);
    h.start(host, "chosen", "engineer");
    for (const tool of ["dw_git", "dw_edit", "comfy_generate", "experience_add", "plan_calendar_sync", "a_new_tool"]) assert.equal(h.announce(host, "chosen", tool, {}).allow, true, `${host} ${tool}`);
  }
  for (const tool of ["session_begin", "persona_select", "mcp__project-0-workspace-rheingold__session_begin", "mcp_rheingold_persona_select", "mcp__rheingold_rheingold__session_begin", "ToolSearch", "AskUserQuestion"]) assert.equal(h.tool("claude", "fresh", tool, {}).allow, true, tool);
  for (const tool of ["mcp__other__session_begin", "mcp__other__rheingold", "mcp__rheingold__dw_git__session_begin", "mcp__rheingold__123_session_begin", "mcp__rheingold__1_gate_status", "mcp__rheingold___session_begin", "mcp__rheingold__-gate_status", "mcp__rheingold__dw_git__rheingold__session_begin", "MCP:_session_begin", "mcp__project-0-workspace-rheingold__dw_git", "Bash", "Read"]) assert.equal(h.tool("claude", "fresh", tool, {}).allow, false, tool);
});

/** A workspace with this config text; returns what the rules say to a tool call and to a prompt. */
function place(config?: string) {
  const root = mkdtempSync(join(tmpdir(), "gfu06-cfg-"));
  for (const folder of [".agents/personas/engineer", "notes", "GITHUB/app/.git"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, ".agents/personas/engineer/identity.md"), "# engineer\n");
  for (const file of ["notes/a.md", "a.png"]) writeFileSync(join(root, file), "x\n");
  if (config !== undefined) writeFileSync(join(root, "rheingold.config.json"), config);
  const ctx = { config: createConfig(root, {}), paths: createPaths(root), clock: createClock(), hash: createHasher(), log: createLog(() => undefined) };
  const run = hookEngine(ctx, hookInfra(ctx, { fs: createFs(), calendar: createCalendarBridge({ disabled: true }), load: (file) => import(file) }));
  const session_id = `gfu06-${randomUUID()}`;
  const prompt = (text: string) => {
    const out = run({ hook_event_name: "UserPromptSubmit", session_id, prompt: text });
    return out.kind === "context" ? out.text ?? "" : "";
  };
  prompt("engineer");
  const says = (payload: object): string => {
    const out = run({ session_id, cwd: root, ...payload });
    return out.kind !== "verdict" ? out.kind : out.verdict.allow ? "allowed" : out.verdict.reason ?? "";
  };
  return {
    root, prompt,
    tool: (tool_name: string, tool_input: Record<string, unknown>) => says({ hook_event_name: "PreToolUse", tool_name, tool_input }),
    shell: (command: string) => says({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } }),
    cursorShell: (command: string) => says({ hook_event_name: "beforeShellExecution", command })
  };
}
const TEXT = "---\ntype: note\n---\nx\n";
const REFUSED = /^Config: .* was not changed\. rheingold\.config\.json is (?:broken|not a JSON object).*only rheingold\.config\.json and \.agents are written/;
const WRITES = ["cp x notes/a.md", "rm notes/a.md", "rm -rf notes", "tee docs/a.md", "echo x > MEMORY.md", "cd notes && touch b.md", "mv notes/a.md /tmp/a", "sed -i '' s/a/b/ notes/a.md", "rm -rf GITHUB/app/src", "git init x && cp a x/a", "magick a.png", "rm rheingold.config.json", "bash -c 'rm notes/a.md'"];
const FREE = ["cat notes/a.md", "ls -la", "grep -rn x notes", "git status", "npm test", "cp notes/a.md /tmp/a", "echo {} > rheingold.config.json", "cp /tmp/good.json rheingold.config.json", "touch .agents/a.md", "cd .agents && rm a.md", "rm /tmp/a", "echo x > /dev/null"];

test("AC4: a broken config closes the workspace", () => {
  for (const config of ["{ not json", "[]", ""]) {
    const w = place(config);
    for (const command of WRITES) for (const said of [w.shell(command), w.cursorShell(command)]) assert.match(said, REFUSED, command);
    // The rule of the gate engine stands before this one and refuses these for its records.
    for (const command of ["rm -rf .", "rm -rf ..", "rm -rf /"]) assert.match(w.shell(command), /^(?:Gates|Config):/, command);
    for (const command of FREE) assert.equal(w.shell(command), "allowed", command);
    for (const path of ["notes/a.md", "docs/new.md", "MEMORY.md", "GITHUB/app/a.md", ".agents-old/a.md"]) {
      assert.match(w.tool("Write", { file_path: join(w.root, path), content: TEXT }), REFUSED, path);
      assert.match(w.tool("Edit", { file_path: path, old_string: "x", new_string: "y" }), REFUSED, path);
      assert.match(w.tool("Delete", { path }), REFUSED, path);
    }
    assert.match(w.tool("NotebookEdit", { notebook_path: "notes/a.ipynb" }), REFUSED);
    for (const path of ["rheingold.config.json", ".agents/a.md", "/tmp/a.md"]) assert.equal(w.tool("Write", { file_path: path.startsWith("/") ? path : join(w.root, path), content: path.endsWith("json") ? "{}" : TEXT }), "allowed", path);
    assert.match(w.tool("Delete", { path: "rheingold.config.json" }), REFUSED, "repaired, not removed");
    assert.equal(w.tool("Read", { file_path: join(w.root, "a.png") }), "allowed");
    assert.match(w.prompt("next"), /Config warning: .* Until then only rheingold\.config\.json and \.agents are written\./);
  }
});

test("AC4: a broken config closes the workspace, a missing or valid one does not", () => {
  for (const config of [undefined, "{}"]) {
    const w = place(config);
    for (const command of WRITES) assert.doesNotMatch(w.shell(command), /^Config:/, command);
    assert.equal(w.tool("Write", { file_path: join(w.root, "notes/b.md"), content: TEXT }), "allowed");
    assert.doesNotMatch(w.prompt("next"), /are written/);
  }
});
