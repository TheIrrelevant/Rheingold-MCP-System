/*
 * ---metadata---
 * type: app-source
 * @description: MCP tools spawn_agent, spawn_resume, spawn_models, spawn_status (names and schemas frozen, F6) and spawn_log (ADR 0018 point 6, per-provider logs): the model id names the family (claude/, gpt/, gemini/, none = free) and the route table picks the provider (ADR 0018); every run logged; a run that cannot start or stops returns status failed with its reason; a charged run stops spawning; caller mistakes come back as tool errors.
 * @layer: backend
 * @depends: @modelcontextprotocol/sdk, zod, kernel/tool-result.ts, features/spawn/logic/run.ts, logic/provider-log.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi and the Free family removed (PIR-01)
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { jsonResult } from "../../kernel/index.ts";
import { LIMIT_MAX, LOG_PROVIDERS, queryLog } from "./logic/provider-log.ts";
import { resumeChild, spawnChild, type SpawnDeps } from "./logic/run.ts";

const reply = (body: unknown, isError = false) => ({ ...jsonResult(body), isError });

async function guarded(work: () => Promise<unknown>) {
  try {
    return reply(await work());
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, true);
  }
}

export function registerSpawnTools(server: McpServer, deps: SpawnDeps): void {
  const { spawner } = deps;

  server.tool(
    "spawn_agent",
    `Spawn a subagent in this workspace. The model names the family; .agents/spawn-routes.md picks the route: "claude/<alias>" or "claude" = Claude (today claude -p on the Claude plan, refused at 90% weekly usage); "gpt/<model>" or "gpt" (alias "codex/") = GPT (today the Codex CLI); "gemini/<model>" or "gemini" = Gemini (today agy on the login of agy). A model is required: without one, or without a family, nothing starts. Every run is logged. A run that cannot start or stops returns status "failed" with failure.reason (login-missing, subscription-ended, quota-reached, rate-limited, model-unavailable, cap-reached, budget-reached, usage-unreadable, hooks-not-fired, timeout, unknown), the raw text, a reset time when known and switchHint; it never moves to another model. Returns agentId for spawn_resume.`,
    {
      persona: z.string().describe("Persona id the child operates as, such as root."),
      task: z.string().describe("The full task. The child has no other context, so include paths, goals, and constraints."),
      model: z.string().describe("Family and model: claude/<alias>, gpt/<model> or gemini/<model> (spawn_models lists provider ids; codex/... still works). There is no default."),
      mode: z.enum(["agent", "plan"]).optional().describe("agent edits and runs; plan only plans. Default agent."),
      parentSession: z.string().optional().describe("The parent session id, for the child's record."),
      taskId: z.string().optional().describe("Task of the gate engine this run counts for, such as EDT-06; gate_status sums its tokens. Its resumes count for it too. Leave it out for work outside a task.")
    },
    async (input) => guarded(() => spawnChild(deps, input))
  );

  server.tool(
    "spawn_resume",
    "Send a follow-up to a child agent from spawn_agent. The child keeps its earlier context, persona and mode. A child with no record and no logged persona is not started: status \"failed\", failure.reason unknown-session.",
    {
      agentId: z.string().describe("agentId returned by spawn_agent."),
      message: z.string().describe("The follow-up instruction."),
      model: z.string().optional().describe("Override the model. Default: the model the child was spawned with.")
    },
    async ({ agentId, message, model }) => guarded(() => resumeChild(deps, agentId, message, model))
  );

  server.tool(
    "spawn_models",
    "List the models a child can use, by provider id: codex/<model> (GPT family), claude/<alias>, gemini/<model> (google provider, Gemini only); subscriptions are included.",
    {},
    async () => guarded(() => spawner.models())
  );

  server.tool(
    "spawn_log",
    "Read the per-provider spawn logs (.agents/logs/spawn/<provider>/YYYY-MM.jsonl): one entry per child run with time, persona, family, model, route, task (first 80 chars), taskId, tokens, duration, status, reason class, estimatedUsd and chargedUsd. Codex and Gemini report the tokens of the whole session at every run, so the last run of a child counts, not the sum. Newest first.",
    {
      provider: z.enum(LOG_PROVIDERS).optional().describe("Only this provider's log."),
      persona: z.string().optional().describe("Only runs of this persona."),
      status: z.string().optional().describe("Only this status, such as finished or failed."),
      reason: z.string().optional().describe("Only this failure reason class, such as quota-reached."),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("First day, YYYY-MM-DD. Default: the first of this month."),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Last day, YYYY-MM-DD. Default: today."),
      limit: z.number().int().min(1).max(LIMIT_MAX).optional().describe("Most entries to return. Default 50.")
    },
    async (filter) => guarded(async () => (deps.providerLog ? queryLog(deps.providerLog.read, filter, deps.now()) : []))
  );

  server.tool(
    "spawn_status",
    "Show for every provider (codex, claude, google) whether it can authenticate; a spawn checks its own provider again.",
    {},
    async () => guarded(() => spawner.status())
  );
}
