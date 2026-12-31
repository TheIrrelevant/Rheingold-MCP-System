/*
 * ---metadata---
 * type: app-source
 * @description: Provider-neutral contract for spawning, resuming, and checking the auth of subagents.
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */

export interface ModelInfo {
  id: string;
  displayName: string;
  aliases: string[];
}

export interface AuthStatus {
  loggedIn: boolean;
  email?: string;
  expiresAt?: string;
}

/** One run of a child agent, as the provider executes it. */
export interface RunRequest {
  /** Full prompt, already wrapped by the subagent protocol. */
  prompt: string;
  modelId: string;
  mode: "agent" | "plan";
  /** Workspace root. The child loads project hooks, rules, and MCP servers from here. */
  cwd: string;
  name: string;
  /** Persona id the child runs as. */
  persona?: string;
}

export interface RunOutcome {
  agentId: string;
  runId: string;
  status: string;
  result?: string;
  error?: string;
  modelId?: string;
  /** Catalog id the spawner asked for (an alias such as claude/haiku); modelId may be the release that ran. A resume needs this one (REL-03 AC1). */
  requestedModel?: string;
  /** The permission mode the run had; set by the spawner, logged so a later resume restores it (REL-02 AC3). */
  mode?: RunRequest["mode"];
  durationMs?: number;
  usage?: Record<string, unknown>;
  /** Billed totals for the whole agent from the SDK usage API (cost lags briefly). Absent when not reported. */
  billedTokens?: number;
  chargedCents?: number;
  /** Set on a failed run: reason class, the CLI's own words, reset time (ADR 0018 point 5). */
  failure?: import("./failure.ts").Failure;
}

export interface Provider {
  readonly id: string;
  /** Model id prefix that routes to this provider (`codex/`, `claude/`); none for a provider that takes every other id (ADR 0017). */
  readonly prefix?: string;
  /** Included models and default. */
  readonly rules: import("./policy.ts").ModelRules;
  /**
   * "mcp": the child calls session_begin and persona_select itself.
   * "marker": the persona marker opens the gate; the child skips both calls and reads identity.md (agy).
   */
  readonly startup?: "mcp" | "marker";
  models(): Promise<ModelInfo[]>;
  status(): Promise<AuthStatus>;
  spawn(request: RunRequest): Promise<RunOutcome>;
  /** Sends a follow-up to an existing child agent; its earlier context is kept. Local agents need the model again. */
  resume(agentId: string, prompt: string, cwd: string, modelId: string, mode?: RunRequest["mode"]): Promise<RunOutcome>;
}
