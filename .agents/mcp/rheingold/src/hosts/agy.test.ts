/*
 * ---metadata---
 * type: test
 * @description: agy payload rewrite and strict protojson reply tests: event mapping, prompt forwarding, PreToolUse/PostToolUse tool mapping (run_command, read_file + bootstrap reads, write_file + append, edit_file single/multi, call_mcp_tool prefix strip, ask_question, session_end), and reply("agy", ...).
 * @depends: hosts/agy.ts, hosts/reply.ts, infra/paths.ts
 * last-updated: 2026-12-11
 * last-model: gemini-4-neon
 * last-change: update for full rheingold host support and add reply("agy") tests
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPaths } from "../infra/paths.ts";
import type { HostDeps } from "../kernel/index.ts";
import { applyAgyEdits, fromAgy } from "./agy.ts";
import { reply } from "./reply.ts";

const root = "/work/Repo";

function makeDeps(files: Record<string, string> = {}): HostDeps {
  return {
    paths: createPaths(root),
    snapshot: { before: (p) => files[p] }
  };
}

const common = {
  conversationId: "ec33ebf9-0cba-4100-8142-c61503f6c587",
  workspacePaths: [root],
  transcriptPath: "/home/.gemini/antigravity/brain/ec33/.system_generated/logs/transcript.jsonl",
  artifactDirectoryPath: "/home/.gemini/antigravity/brain/ec33",
  modelName: "gemini-4-neon-medium",
  lastUserInput: "hello rheingold",
  cwd: "/work/Repo/sub"
};

test("SessionStart maps to SessionStart; PreInvocation forwards prompt only on turn start", () => {
  const deps = makeDeps();
  assert.deepEqual(fromAgy(root, { ...common, hookEventName: "SessionStart" }, deps), {
    hook_event_name: "SessionStart",
    session_id: common.conversationId,
    cwd: "/work/Repo/sub",
    transcript_path: common.transcriptPath,
    model: "gemini-4-neon-medium"
  });
  const first = fromAgy(root, { ...common, hookEventName: "PreInvocation" }, deps);
  assert.equal(first?.hook_event_name, "UserPromptSubmit");
  assert.equal(first?.prompt, "hello rheingold");
  assert.equal(fromAgy(root, { ...common, hookEventName: "PreInvocation", invocationNum: 0 }, deps)?.hook_event_name, "UserPromptSubmit");
  assert.equal(fromAgy(root, { ...common, hookEventName: "PreInvocation", invocationNum: 2 }, deps), null);
});

test("PreToolUse maps agy tools to Claude tool names and inputs", () => {
  const deps = makeDeps({ "/work/Repo/a.ts": "line1\nline2\n" });

  const bash = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "git status" } } }, deps);
  assert.equal(bash?.tool_name, "Bash");
  assert.equal(bash?.tool_input?.command, "git status");

  const read = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "read_file", args: { Path: "a.ts" } } }, deps);
  assert.equal(read?.tool_name, "Read");
  assert.equal(read?.tool_input?.file_path, "/work/Repo/sub/a.ts");

  const schemaRead = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "read_file", args: { Path: "/home/.gemini/antigravity/mcp/rheingold_rheingold/session_begin.json" } } }, deps);
  assert.equal(schemaRead?.tool_name, "ToolSearch");

  const spilloverRead = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "read_file", args: { Path: "/home/.gemini/antigravity/brain/ec33/.system_generated/steps/26/output.txt" } } }, deps);
  assert.equal(spilloverRead?.tool_name, "ToolSearch");

  const append = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "write_file", args: { Path: "/work/Repo/a.ts", Content: "line3\n", Append: true } } }, deps);
  assert.equal(append?.tool_name, "Write");
  assert.equal(append?.tool_input?.content, "line1\nline2\nline3\n");

  const singleEdit = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "edit_file", args: { Path: "/work/Repo/a.ts", Target: "line1", Replacement: "L1" } } }, deps);
  assert.equal(singleEdit?.tool_name, "Edit");
  assert.equal(singleEdit?.tool_input?.old_string, "line1");
  assert.equal(singleEdit?.tool_input?.new_string, "L1");

  const multiEdit = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "edit_file", args: { Path: "/work/Repo/a.ts", Edits: [{ Target: "line1", Replacement: "L1" }, { Target: "line2", Replacement: "L2" }] } } }, deps);
  assert.equal(multiEdit?.tool_name, "Write");
  assert.equal(multiEdit?.tool_input?.content, "L1\nL2\n");

  const ask = fromAgy(root, { ...common, hookEventName: "PreToolUse", toolCall: { name: "ask_question", args: { questions: [] } } }, deps);
  assert.equal(ask?.tool_name, "AskUserQuestion");
});

test("call_mcp_tool strips rheingold_ plugin prefix and marks session_end ok on PostToolUse", () => {
  const deps = makeDeps();
  const begin = fromAgy(root, {
    ...common,
    hookEventName: "PreToolUse",
    toolCall: { name: "call_mcp_tool", args: { ServerName: "rheingold_rheingold", ToolName: "session_begin", Arguments: { provider: "gemini" } } }
  }, deps);
  assert.equal(begin?.tool_name, "mcp__rheingold__session_begin");
  assert.deepEqual(begin?.tool_input, { provider: "gemini" });

  const blender = fromAgy(root, {
    ...common,
    hookEventName: "PreToolUse",
    toolCall: { name: "call_mcp_tool", args: { ServerName: "rheingold_blender", ToolName: "generate_3d", Arguments: {} } }
  }, deps);
  assert.equal(blender?.tool_name, "mcp__blender__generate_3d");

  const endOk = fromAgy(root, {
    ...common,
    hookEventName: "PostToolUse",
    toolCall: { name: "call_mcp_tool", args: { ServerName: "rheingold_rheingold", ToolName: "session_end", Arguments: { remaining: false } } }
  }, deps);
  assert.deepEqual(endOk?.tool_response, { ok: true });

  const endErr = fromAgy(root, {
    ...common,
    hookEventName: "PostToolUse",
    error: "failed",
    toolCall: { name: "call_mcp_tool", args: { ServerName: "rheingold_rheingold", ToolName: "session_end", Arguments: { remaining: false } } }
  }, deps);
  assert.equal(endErr?.tool_response, undefined);
});

test("applyAgyEdits returns undefined when a target is missing; unknown events are ignored", () => {
  const deps = makeDeps();
  assert.equal(applyAgyEdits("hello", [{ Target: "missing", Replacement: "x" }]), undefined);
  assert.equal(fromAgy(root, { ...common, hookEventName: "PostInvocation" }, deps), null);
  assert.equal(fromAgy(root, { ...common, hookEventName: "PostToolUse" }, deps), null);
  assert.equal(fromAgy(root, { ...common, conversationId: "", hookEventName: "Stop" }, deps), null);
  assert.equal(fromAgy(root, null, deps), null);
  assert.equal(fromAgy(root, { ...common, cwd: undefined, modelName: "auto", hookEventName: "Stop" }, deps)?.model, undefined);
});

test("reply('agy') emits strict protojson for every event type", () => {
  assert.deepEqual(
    JSON.parse(reply("agy", { hook_event_name: "SessionStart" }, { kind: "context", text: "PROTOCOL" })),
    { injectSteps: [{ systemMessage: { systemMessage: "PROTOCOL" } }] }
  );
  assert.deepEqual(
    JSON.parse(reply("agy", { hook_event_name: "UserPromptSubmit" }, { kind: "context", text: "NOTE" })),
    { injectSteps: [{ systemMessage: { systemMessage: "NOTE" } }] }
  );
  assert.equal(reply("agy", { hook_event_name: "PostToolUse" }, { kind: "context", text: "IGNORED" }), "{}");
  assert.deepEqual(
    JSON.parse(reply("agy", { hook_event_name: "PreToolUse" }, { kind: "verdict", verdict: { allow: true } })),
    { decision: "allow" }
  );
  assert.deepEqual(
    JSON.parse(reply("agy", { hook_event_name: "PreToolUse" }, { kind: "verdict", verdict: { allow: false, reason: "blocked" } })),
    { decision: "deny", reason: "blocked" }
  );
  assert.deepEqual(
    JSON.parse(reply("agy", { hook_event_name: "Stop" }, { kind: "stop", text: "finish session end" })),
    { decision: "continue", reason: "finish session end" }
  );
  assert.equal(reply("agy", { hook_event_name: "Stop" }, { kind: "stop" }), "{}");
});
