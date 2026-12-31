/*
 * ---metadata---
 * type: app-source
 * @description: What a spawned child leaves to its parent (GFU-06; MEMORY.md, Subagents): the session tools, and every commit and push, by git in a shell and by the dw_ tools that commit, push or publish. Pure.
 * @layer: business
 * @depends: kernel/git-command.ts, kernel/types.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-06); childToolVerdict moved here from guard.ts
 */
import { ALLOW, commitsOrPushes, deny, gitCalls, type Verdict } from "../../../kernel/index.ts";

/** Tools a spawned child may not call, on every host (agy MCP calls arrive as mcp__<server>__<tool>, Cursor as MCP:<tool>). */
const CHILD_DENIED = /(?:^|__|:)(spawn_agent|spawn_resume|handoff_write|session_end)$/;
/** The Example App tools with actions that change a repository's history. */
const REPO_TOOL = /(?:^|__|:)dw_(git|export|board)$/;
/** dw_git is open by what it may do, so an action nobody listed is refused. */
const GIT_OPEN = new Set(["status", "log", "show", "diff", "blame", "branches", "tags", "mergeBase", "fetch", "identity", "catFile", "remotes", "stash.list", "add"]);
/** The other two mostly read or write files; these commit, push or publish. */
const SENDS: Readonly<Record<string, ReadonlySet<string>>> = {
  export: new Set(["publish", "publishRetry", "update", "product-update", "bump-ds", "template-update"]),
  board: new Set(["upload", "save"])
};
const REPORT = "Report your summary, changed files, checks and open items instead.";

export function childToolVerdict(tool: string, child: boolean, input: Readonly<Record<string, unknown>> = {}): Verdict {
  if (!child) return ALLOW;
  const own = CHILD_DENIED.exec(tool)?.[1];
  if (own) return deny(`Child: ${own} belongs to the parent session (MEMORY.md Subagents). ${REPORT}`);
  const kind = REPO_TOOL.exec(tool)?.[1];
  if (kind === undefined) return ALLOW;
  const { action } = input;
  // An action that is no text cannot be judged.
  const open = typeof action === "string" && (kind === "git" ? GIT_OPEN.has(action) : !SENDS[kind].has(action));
  return !open ? deny(`Child: dw_${kind} ${typeof action === "string" ? action : "without a readable action"} belongs to the parent session, which commits and pushes (MEMORY.md Subagents). ${REPORT}`) : ALLOW;
}

/** A shell command of a child: no git call that commits or pushes. */
export function childShellVerdict(command: string, child: boolean): Verdict {
  const call = child ? gitCalls(command).find(commitsOrPushes) : undefined;
  return call ? deny(`Child: git ${call.name} belongs to the parent session, which commits and pushes (MEMORY.md Subagents). Leave the changes in the work tree. ${REPORT}`) : ALLOW;
}
