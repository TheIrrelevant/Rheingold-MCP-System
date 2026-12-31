/*
 * ---metadata---
 * type: app-source
 * @description: MCP tools session_begin, persona_select, session_end (names and schemas frozen, F6). session_end judges by the receipts of the session it names.
 * @layer: backend
 * @depends: @modelcontextprotocol/sdk, zod, kernel/ports.ts, kernel/tool-result.ts, features/session/logic/begin.ts, logic/receipts.ts
 * last-updated: 2026-12-25
 * last-model: claude-opus-5-6
 * last-change: session_begin no longer repeats MEMORY.md
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { jsonResult, type SessionReceipt } from "../../kernel/index.ts";
import { beginSession, selectPersona, type BeginSources, type Run } from "./logic/begin.ts";
import { certify } from "./logic/receipts.ts";

export interface SessionToolDeps {
  sources: BeginSources;
  run: Run;
  /** What the hooks saw the session with this id save. */
  receipts(id: string): SessionReceipt[];
}

export function registerSessionTools(server: McpServer, deps: SessionToolDeps): void {
  server.tool(
    "session_begin",
    "Read workspace instructions, preferences, personas, project MCP servers and open handoffs. Call this before any task work.",
    {
      provider: z.string().describe("Model provider family, such as grok or claude."),
      model: z.string().describe("Model id for this session."),
      memoryLoaded: z.boolean().optional().describe("True when MEMORY.md is already in context (Claude Code imports it via CLAUDE.md).")
    },
    async ({ provider, model, memoryLoaded }) => {
      return { content: [{ type: "text" as const, text: beginSession(deps.sources, deps.run, provider, model, memoryLoaded) }] };
    }
  );

  server.tool(
    "persona_select",
    "Lock the session persona after the user chooses one. Call session_begin first.",
    {
      personaId: z.string().describe("Persona directory id, such as root.")
    },
    async ({ personaId }) => {
      try {
        return { content: [{ type: "text", text: selectPersona(deps.sources, deps.run, personaId) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : "persona_select failed";
        return { content: [{ type: "text", text: message }], isError: true };
      }
    }
  );

  server.tool(
    "session_end",
    "Close the session. Blocks until this session has recorded an experience lesson, and until it has written a handoff note when work remains. The answer names what it was judged by.",
    {
      remaining: z.boolean().describe("True when work is left for the next session. Then handoff_write must run first."),
      session: z.string().optional().describe("This session's id, from the session end protocol.")
    },
    async ({ remaining, session }) => {
      const result = session ? certify(deps.receipts(session), remaining) : { ok: false, reason: "session_end closes the session it names. Call it again with this session's id." };
      return { ...jsonResult(result), isError: !result.ok };
    }
  );
}
