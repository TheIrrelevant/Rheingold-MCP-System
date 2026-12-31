/*
 * ---metadata---
 * type: app-source
 * @description: MCP tools handoff_write and handoff_read (names, texts and schemas frozen, F6); the session's model and persona come from the caller.
 * @layer: backend
 * @depends: @modelcontextprotocol/sdk, zod, kernel/tool-result.ts, features/handoff/logic/handoffs.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: item, revision, refusals (REL-08)
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { jsonResult, type Clock } from "../../kernel/index.ts";
import { readHandoff, writeHandoff, type HandoffStore } from "./logic/handoffs.ts";

export type HandoffDeps = {
  store: HandoffStore;
  clock: Clock;
  /** Model and persona of the session with this id, stamped into the note; `problem` = the author is not certain, so nothing is written. */
  session: (id: string) => { model?: string; persona?: string; problem?: string };
};

export function registerHandoffTools(server: McpServer, deps: HandoffDeps): void {
  server.tool(
    "handoff_write",
    "Hand the project to the next session: the current short-term state, what is mid-way and the next concrete step. Replaces the note of the project, or of its item when the project has several tracks. A note of another session is replaced only with the revision handoff_read gave; a refused call leaves it as it is. Long-term goals and tracks belong in masterplan.md, not here. Write it so a session with an empty context can continue.",
    {
      project: z.string().describe("Project name, such as Example App."),
      item: z.string().optional().describe("The work item, such as REL-08, when the project has more than one track; each item has a note of its own."),
      revision: z.number().int().min(0).optional().describe("The revision from handoff_read; needed when another session wrote the note. It belongs to the item that was read."),
      session: z.string().describe("This session's id, from the session end protocol."),
      task: z.string().describe("The task the user gave, in their words."),
      done: z.array(z.string()).describe("Finished items, with commit or version where there is one."),
      remaining: z.array(z.string()).describe("Items left for the next session. Empty when the task is complete."),
      next: z.string().describe("The first concrete step for the next session."),
      links: z.array(z.string()).optional().describe("Plan files and documents the work follows, workspace-relative."),
      run: z.string().optional().describe("Where and how to run or check the work: paths, commands, ports."),
      notes: z.string().optional().describe("Decisions, warnings, and traps the next session must know.")
    },
    async (note) => {
      const { problem, ...author } = deps.session(note.session);
      if (problem) return { ...jsonResult({ error: problem }), isError: true };
      try {
        return jsonResult(writeHandoff(deps.store, deps.clock, { ...note, ...author }));
      } catch (error) {
        return { ...jsonResult({ error: error instanceof Error ? error.message : String(error) }), isError: true };
      }
    }
  );

  server.tool(
    "handoff_read",
    "Read the current handoff of a project before continuing its work. With several notes and no item it returns the list to choose from. revision is what handoff_write needs to replace the note.",
    {
      project: z.string(),
      item: z.string().optional().describe("The work item; blank for the note without one.")
    },
    async ({ project, item }) => jsonResult(readHandoff(deps.store, project, item))
  );
}
