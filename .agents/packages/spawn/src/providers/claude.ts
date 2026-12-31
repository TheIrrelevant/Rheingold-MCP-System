/*
 * ---metadata---
 * type: app-source
 * @description: Claude Code CLI provider (ADR 0017): `claude -p --output-format json` children on a Claude subscription (claude.ai login); models `claude/<alias>`; permission mode auto (plan: plan), never bypass; spawn, resume, Agent / Task, handoff_write and session_end are disallowed; resume by session id. The reported list cost is not a charge.
 * @layer: infra
 * @depends: node:crypto, node:os, node:path, node:child_process, providers/cli-run.ts, provider.ts, policy.ts, failure.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the session id is chosen before the start, a child stopped at the limit keeps it and a late report (BUG-05)
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { classify } from "../failure.ts";
import type { ModelRules } from "../policy.ts";
import type { ModelInfo, Provider, RunOutcome, RunRequest } from "../provider.ts";
import { runCli, subscriptionEnv } from "./cli-run.ts";

const CLAUDE = process.env.RHEINGOLD_CLAUDE ?? join(homedir(), ".local", "bin", "claude");
const TIMEOUT_MS = Number(process.env.RHEINGOLD_CLAUDE_TIMEOUT_MS ?? 20 * 60_000);
export const CLAUDE_PREFIX = "claude/";

/** A child never spawns, starts sub-agents, writes handoffs or ends the session (MEMORY.md, Subagents). */
export const CLAUDE_DISALLOWED = [
  "Agent", "Task",
  "mcp__rheingold__spawn_agent", "mcp__rheingold__spawn_resume",
  "mcp__rheingold__handoff_write", "mcp__rheingold__session_end"
];

/** CLI aliases; "claude" alone means sonnet. */
export const CLAUDE_MODELS: ModelInfo[] = [
  { id: "claude/sonnet", displayName: "Claude Sonnet", aliases: ["claude"] },
  { id: "claude/opus", displayName: "Claude Opus", aliases: [] },
  { id: "claude/fable", displayName: "Claude Fable", aliases: [] },
  { id: "claude/haiku", displayName: "Claude Haiku", aliases: [] }
];

export const CLAUDE_RULES: ModelRules = {
  defaultModel: "claude/sonnet",
  // Runs on a Claude subscription, never on API credit (the child env drops the API keys); weekly budget checked by rheingold.
  isIncluded: (model) => model.id.startsWith(CLAUDE_PREFIX),
  paidHint: "is not a Claude model"
};

const alias = (modelId: string) => (modelId.startsWith(CLAUDE_PREFIX) ? modelId.slice(CLAUDE_PREFIX.length) : modelId);

// Pin the verified Haiku release so an account alias cannot silently route to Sonnet.
const HAIKU = "claude-haiku-5-5";
export function haikuError(requested: string, actual?: string): string | undefined {
  if (alias(requested) !== "haiku") return undefined;
  if (actual && /^claude\/claude-haiku-5-5(?:-\d{8})?$/.test(actual)) return undefined;
  return "Requested " + HAIKU + ", reported " + (actual ?? "unknown") + ".";
}

/** `sessionId` continues that session; `newId` names the one a first run opens. */
export function claudeArgs(request: Pick<RunRequest, "modelId" | "mode" | "prompt">, sessionId?: string, newId?: string): string[] {
  return [
    "-p", "--output-format", "json",
    "--model", alias(request.modelId) === "haiku" ? HAIKU : alias(request.modelId),
    "--permission-mode", request.mode === "plan" ? "plan" : "auto",
    "--disallowedTools", ...CLAUDE_DISALLOWED,
    // CLAUDE.md already loads MEMORY.md; the preferences come with session_begin, which a marker child skips.
    "--append-system-prompt-file", "USER-PREFERENCES.md",
    // No advisor calls in a child: they spend Claude quota on a second model.
    "--settings", JSON.stringify({ advisorModel: "" }),
    ...(sessionId ? ["--resume", sessionId] : newId ? ["--session-id", newId] : []),
    "--", request.prompt
  ];
}

interface ClaudeResult {
  result?: string;
  is_error?: boolean;
  session_id?: string;
  subtype?: string;
  total_cost_usd?: number;
  usage?: Record<string, number>;
  modelUsage?: Record<string, { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number }>;
}

/** The model that did most of the work (an advisor or helper model is smaller), as `claude/<canonical id>`. */
export function realModel(out: ClaudeResult | undefined): string | undefined {
  const rows = Object.entries(out?.modelUsage ?? {});
  if (rows.length === 0) return undefined;
  const size = (u: { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number }) =>
    (u.inputTokens ?? 0) + (u.outputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0);
  const [id] = rows.reduce((a, b) => (size(b[1]) > size(a[1]) ? b : a));
  return `${CLAUDE_PREFIX}${id}`;
}

/** The single JSON object `claude -p --output-format json` prints. */
export function parseClaude(text: string): ClaudeResult | undefined {
  try {
    return JSON.parse(text) as ClaudeResult;
  } catch {
    return undefined;
  }
}

export function tokensOf(usage: Record<string, number> | undefined): number {
  if (!usage) return 0;
  return ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]
    .reduce((sum, key) => sum + (typeof usage[key] === "number" ? usage[key] : 0), 0);
}

async function run(request: Pick<RunRequest, "modelId" | "mode" | "prompt" | "cwd">, sessionId?: string): Promise<RunOutcome> {
  const lines: string[] = [];
  // The CLI prints its id only with the result, which a stopped run never gives.
  const newId = randomUUID();
  const r = await runCli(CLAUDE, claudeArgs(request, sessionId, newId), request.cwd, TIMEOUT_MS, (line) => lines.push(line));
  const out = parseClaude(lines.join("\n"));
  const actual = realModel(out);
  // Non-JSON output: return the CLI's own words (stdout, else the stderr tail), not a summary (SMF-01 gap 3).
  const plain = lines.join("\n").trim() || r.stderr.trim();
  const error = r.killed ?? (!out ? plain || `claude printed no result (exit ${r.code})` : out.is_error ? out.result ?? out.subtype ?? "error" : haikuError(request.modelId, actual));
  const late = /^timeout/.test(r.killed ?? "");
  const id = out?.session_id ?? sessionId ?? (late ? newId : "unknown");
  const tokens = tokensOf(out?.usage);
  return {
    agentId: id,
    runId: `${id}@${Date.now()}`,
    status: error ? "error" : "finished",
    // A report that came while the child was being stopped is still one.
    result: error && !(late && !out?.is_error) ? undefined : out?.result,
    error,
    failure: error ? classify("claude", { text: error, stderr: r.stderr, code: r.code, killed: r.killed }) : undefined,
    // The model that really ran (the CLI may pick another one than asked); the log shows this one.
    modelId: actual ?? request.modelId,
    durationMs: r.durationMs,
    // List-price figure on a subscription: informational only, never chargedCents (ADR 0017, rule 3).
    usage: { totalTokens: tokens, listCostUsd: out?.total_cost_usd },
    billedTokens: tokens
  };
}

export const claudeProvider: Provider = {
  id: "claude",
  prefix: CLAUDE_PREFIX,
  rules: CLAUDE_RULES,
  startup: "marker",
  async models() {
    return CLAUDE_MODELS;
  },
  async status() {
    const out = spawnSync(CLAUDE, ["auth", "status"], { encoding: "utf8", env: subscriptionEnv(), timeout: 15_000 });
    try {
      const s = JSON.parse(out.stdout ?? "") as { loggedIn?: boolean; authMethod?: string };
      return { loggedIn: s.loggedIn === true && s.authMethod === "claude.ai" };
    } catch {
      return { loggedIn: false };
    }
  },
  spawn: (request) => run(request),
  resume: (agentId, prompt, cwd, modelId, mode = "plan") => run({ prompt, cwd, modelId, mode }, agentId)
};
