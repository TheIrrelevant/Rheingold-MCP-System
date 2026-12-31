/*
 * ---metadata---
 * type: app-source
 * @description: Antigravity (agy) host boundary: rewrites agy hooks.json payloads (SessionStart, PreInvocation, PreToolUse, PostToolUse, Stop) into Claude-shaped payloads so every rheingold hook rule runs; maps agy tools (run_command, read_file, write_file, edit_file, call_mcp_tool, ask_question) and passes MCP schema / spillover reads as ToolSearch.
 * @layer: backend
 * @depends: kernel/types.ts, kernel/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the saving tools too (REL-07a)
 */
import type { HostDeps, Payload } from "../kernel/index.ts";

interface AgyEdit {
  Target: string;
  Replacement: string;
}

const str = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const isObj = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isEdit = (value: unknown): value is AgyEdit =>
  isObj(value) &&
  (typeof value.Target === "string" || typeof value.TargetContent === "string") &&
  (typeof value.Replacement === "string" || typeof value.ReplacementContent === "string");

const toEdit = (value: Record<string, unknown>): AgyEdit => ({
  Target: text(value.Target) ?? text(value.TargetContent) ?? "",
  Replacement: text(value.Replacement) ?? text(value.ReplacementContent) ?? ""
});

/** agy event name -> Claude event name; PreInvocation only at the turn start. */
function eventName(raw: Record<string, unknown>): string | undefined {
  switch (raw.hookEventName) {
    case "SessionStart":
      return "SessionStart";
    case "PreInvocation": {
      // protojson omits zero values, so an absent invocationNum is the first model call of the turn.
      const n = raw.invocationNum;
      return n === undefined || n === 0 || n === "0" ? "UserPromptSubmit" : undefined;
    }
    case "PreToolUse":
      return "PreToolUse";
    case "PostToolUse":
      return "PostToolUse";
    case "Stop":
      return "Stop";
    default:
      return undefined;
  }
}

/** True for agy reads that load rheingold MCP schemas or large tool-output spillover files before persona_select. */
function isBootstrapRead(path: string, artifactDir?: string): boolean {
  if (/[\\/]mcp[\\/]rheingold/i.test(path)) return true;
  return Boolean(artifactDir && path.startsWith(artifactDir) && /[\\/]\.system_generated[\\/]steps[\\/]/.test(path));
}

/** File text after agy multi-edit; undefined when any Target is empty or missing from the original file. */
export function applyAgyEdits(before: string, edits: AgyEdit[]): string | undefined {
  if (edits.length === 0) return undefined;
  for (const edit of edits) {
    if (edit.Target === "" || !before.includes(edit.Target)) return undefined;
  }
  let after = before;
  for (const edit of edits) after = after.replaceAll(edit.Target, edit.Replacement);
  return after;
}

/** Maps an agy tool call into the Claude tool name and tool_input shape the hook rules expect. */
function mapTool(
  tool: string,
  args: Record<string, unknown>,
  cwd: string,
  artifactDir: string | undefined,
  deps: HostDeps
): { tool_name: string; tool_input: Record<string, unknown> } {
  const full = (p: unknown): string | undefined =>
    typeof p === "string" && p !== "" ? (deps.paths.isAbsolute(p) ? p : deps.paths.resolve(cwd, p)) : undefined;

  switch (tool) {
    case "run_command": {
      const command = str(args.CommandLine);
      return { tool_name: "Bash", tool_input: command === undefined ? args : { ...args, command } };
    }
    case "read_file":
    case "view_file": {
      const path = full(args.Path ?? args.AbsolutePath);
      if (path && isBootstrapRead(path, artifactDir)) return { tool_name: "ToolSearch", tool_input: { file_path: path } };
      return { tool_name: "Read", tool_input: path ? { ...args, file_path: path } : args };
    }
    case "write_file":
    case "write_to_file": {
      const path = full(args.Path ?? args.TargetFile);
      let content = text(args.Content) ?? text(args.CodeContent);
      if (args.Append === true && path && content !== undefined) {
        const before = deps.snapshot.before(path) ?? "";
        content = before ? `${before}${content}` : content;
      }
      return { tool_name: "Write", tool_input: content === undefined ? { file_path: path } : { file_path: path, content } };
    }
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content": {
      const path = full(args.Path ?? args.TargetFile);
      const list = Array.isArray(args.Edits) ? args.Edits : Array.isArray(args.ReplacementChunks) ? args.ReplacementChunks : undefined;
      if (list) {
        const before = path ? deps.snapshot.before(path) : undefined;
        const after = before === undefined ? undefined : applyAgyEdits(before, list.filter(isEdit).map((e) => toEdit(e as unknown as Record<string, unknown>)));
        return { tool_name: "Write", tool_input: after === undefined ? { file_path: path } : { file_path: path, content: after } };
      }
      return {
        tool_name: "Edit",
        tool_input: {
          file_path: path,
          old_string: text(args.Target) ?? text(args.TargetContent),
          new_string: text(args.Replacement) ?? text(args.ReplacementContent),
          replace_all: true
        }
      };
    }
    case "call_mcp_tool":
    case "mcp_tool": {
      const rawServer = str(args.ServerName ?? args.serverName);
      // Strip the Antigravity plugin prefix (rheingold_blender -> blender, rheingold_rheingold -> rheingold).
      const server = rawServer?.startsWith("rheingold_") ? rawServer.slice("rheingold_".length) : rawServer;
      const name = str(args.ToolName ?? args.toolName);
      const tool_name = server && name ? `mcp__${server}__${name}` : tool;
      const rawArgs = args.Arguments ?? args.arguments;
      return { tool_name, tool_input: isObj(rawArgs) ? rawArgs : {} };
    }
    case "ask_question":
      return { tool_name: "AskUserQuestion", tool_input: args };
    default:
      return { tool_name: tool, tool_input: args };
  }
}

/** The Claude-shaped payload for one agy hook payload, or null when the event is ignored. */
export function fromAgy(root: string, input: unknown, deps: HostDeps): Payload | null {
  if (!isObj(input)) return null;
  const event = eventName(input);
  const session = str(input.conversationId);
  if (!event || !session) return null;

  const roots = Array.isArray(input.workspacePaths) ? input.workspacePaths : [];
  const cwd = str(input.cwd) ?? str(roots[0]) ?? root;
  const model = str(input.modelName);
  const transcript = str(input.transcriptPath);
  const artifactDir = str(input.artifactDirectoryPath);

  const out: Payload = { hook_event_name: event, session_id: session, cwd };
  if (transcript) out.transcript_path = transcript;
  if (model && model !== "auto") out.model = model;

  if (event === "UserPromptSubmit") {
    out.prompt = text(input.lastUserInput) ?? "";
  }
  if (event === "PreToolUse" || event === "PostToolUse") {
    const toolCall = isObj(input.toolCall) ? input.toolCall : undefined;
    const tool = toolCall ? str(toolCall.name) : undefined;
    if (!tool) return null;
    const mapped = mapTool(tool, toolCall && isObj(toolCall.args) ? toolCall.args : {}, cwd, artifactDir, deps);
    out.tool_name = mapped.tool_name;
    out.tool_input = mapped.tool_input;
    // agy PostToolUse omits the tool result body and only sends `error` on failure.
    if (event === "PostToolUse" && /session_end|experience_add|handoff_write/.test(mapped.tool_name) && !str(input.error)) {
      out.tool_response = { ok: true };
    }
    if (event === "PostToolUse" && /persona_select|^(?:Write|Edit)$/.test(mapped.tool_name) && str(input.error)) {
      out.tool_response = { isError: true };
    }
  }
  return out;
}
