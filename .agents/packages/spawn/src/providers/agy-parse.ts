/*
 * ---metadata---
 * type: app-source
 * @description: Pure parts of the google (Antigravity agy) provider (ADR 0018 point 8): model list (Gemini only, claude-* never), print-mode args (prompt last, never --effort or a permission bypass), the JSON result of `agy -p --output-format json`, and the quota check from `agy usage --json` (unknown quota = proceed). Facts from SMF-01 / SMF-02 (agy 1.6.1).
 * @layer: infra
 * @depends: provider.ts, policy.ts, prompt.ts
 * last-updated: 2026-12-21
 * last-model: claude-opus-5-5
 * last-change: agySettings, session permission grants passed as --settings (spawn-agy-fixes 01a)
 */
import type { ModelRules } from "../policy.ts";
import type { ModelInfo, RunRequest } from "../provider.ts";
import { RULES_PREAMBLE } from "../prompt.ts";

/** Family prefix of Gemini models (SMF-03 decision 4); the provider and its log are named `google`. */
export const GEMINI_PREFIX = "gemini/";

export const AGY_RULES: ModelRules = {
  defaultModel: "gemini/gemini-helium-high",
  // Gemini models on the login of agy; agy also lists claude-* models, which never run through agy (ADR 0018 point 8).
  isIncluded: (model) => model.id.startsWith(`${GEMINI_PREFIX}gemini-`),
  paidHint: "is not a Gemini model (Claude runs only through the claude route)"
};

/** The id agy expects: `gemini/gemini-helium-high` -> `gemini-helium-high`. */
export const bareModel = (modelId: string): string => (modelId.startsWith(GEMINI_PREFIX) ? modelId.slice(GEMINI_PREFIX.length) : modelId);

/** Rows of `agy models`: "<id>\t<display name>"; only gemini-* ids, as `gemini/<id>`; the default also as "gemini". */
export function parseAgyModels(text: string): ModelInfo[] {
  return text
    .split("\n")
    .map((line) => line.split("\t").map((cell) => cell.trim()))
    .filter(([id, name]) => Boolean(id) && Boolean(name) && id.startsWith("gemini-"))
    // The default model answers to the bare family word "gemini" (like "claude" and "codex").
    .map(([id, name]) => ({ id: `${GEMINI_PREFIX}${id}`, displayName: name, aliases: `${GEMINI_PREFIX}${id}` === AGY_RULES.defaultModel ? ["gemini"] : [] }));
}

/**
 * Print-mode args. `-p` takes the next argument as its prompt, so the prompt comes right after it, last
 * (SMF-02). The model id carries the effort; `--effort` next to it is a startup error.
 */
/** First message of a new agy child: agy loads only the root AGENTS.md, so the child reads the rule files first (SWP-04 AC5). */
export function agyFirstPrompt(prompt: string): string {
  return RULES_PREAMBLE + prompt;
}

/** Prompt of one agy run: the first-message preamble for a new child (no conversation id); a resume keeps its context and gets none (review 1 F2). */
export function agyRunPrompt(prompt: string, conversationId?: string): string {
  return conversationId ? prompt : agyFirstPrompt(prompt);
}

/** Read-only command prefixes a child may run in both modes; no find (-delete, -exec), no node or package runners. */
export const AGY_READ_COMMANDS = ["grep", "rg", "ls", "cat", "head", "tail", "wc", "git status", "git log", "git diff", "git show"];

/**
 * Session-only permission grants (`--settings`): headless agy auto-denies every call it would prompt for and
 * cancels the run (spawn-agy-fixes E1). Workspace read and read-only commands in both modes, workspace write in
 * agent mode; absolute paths only, never a wildcard grant or the bypass flag (E2, E3).
 */
export function agySettings(mode: RunRequest["mode"], cwd?: string): string {
  const files = cwd ? [`read_file(${cwd})`, ...(mode === "plan" ? [] : [`write_file(${cwd})`])] : [];
  return JSON.stringify({ permissions: { allow: [...files, ...AGY_READ_COMMANDS.map((c) => `command(${c})`)] } });
}

export function agyArgs(request: Pick<RunRequest, "modelId" | "mode" | "prompt"> & { cwd?: string }, conversationId?: string): string[] {
  return [
    "--output-format", "json",
    "--mode", request.mode === "plan" ? "plan" : "accept-edits",
    "--model", bareModel(request.modelId),
    ...(conversationId ? ["--conversation", conversationId] : []),
    "--settings", agySettings(request.mode, request.cwd),
    "-p", request.prompt
  ];
}

export interface AgyResult {
  conversation_id?: string;
  status?: string;
  response?: string;
  error?: string;
  finished_reason?: string;
  usage?: { input_tokens?: number; output_tokens?: number; thinking_tokens?: number; cache_read_tokens?: number; total_tokens?: number };
}

/** The JSON object `agy -p --output-format json` prints; undefined when stdout is not one. */
export function parseAgyResult(text: string): AgyResult | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    return JSON.parse(trimmed) as AgyResult;
  } catch {
    return undefined;
  }
}

/** Tokens of a run: agy's total plus thinking (total_tokens leaves thinking out; probe d: 26713 + 1131 = 27844). */
export function agyTokens(result: AgyResult | undefined): number {
  const u = result?.usage ?? {};
  return (u.total_tokens ?? (u.input_tokens ?? 0) + (u.output_tokens ?? 0)) + (u.thinking_tokens ?? 0);
}

/** Why the run failed, in agy's words, or undefined for a complete answer. */
export function agyError(result: AgyResult | undefined): string | undefined {
  if (!result) return undefined;
  // SUCCESS without text: agy cancelled the run (seen after a permission denied in plan mode, SMF-05); the cause is not in the JSON.
  if (result.status === "SUCCESS" && !result.finished_reason && !result.response?.trim()) {
    return "agy returned SUCCESS with an empty response, so the child reported nothing; likely cause: agy cancelled the run after a refused permission (plan mode). Resume the child or spawn again with a narrower task.";
  }
  if (result.status === "SUCCESS" && !result.finished_reason) return undefined;
  return result.error || result.finished_reason || result.status || "agy error";
}

export interface QuotaCheck {
  /** True only when a Gemini bucket reports 0 remaining. */
  blocked: boolean;
  /** The blocking bucket's reset time (ISO, UTC). */
  resetAt?: string;
  /** Lowest known Gemini remaining fraction, for the log. */
  remaining?: number;
}

interface Bucket { id?: string; window?: string; remaining_fraction?: number; reset_time?: string }

/**
 * Gemini quota from `agy usage --json` (`command.data.groups[].buckets[]`). A missing fraction, a missing
 * group or unreadable output means "proceed": agy omits the fraction when unknown and the fetch often fails
 * on the network, which must never block a spawn (SMF-03 3c).
 */
export function parseQuota(text: string): QuotaCheck {
  let buckets: Bucket[] = [];
  try {
    const data = JSON.parse(text) as { command?: { data?: { groups?: Array<{ name?: string; buckets?: Bucket[] }> } } };
    const gemini = data.command?.data?.groups?.find((g) => /gemini/i.test(g.name ?? ""));
    buckets = gemini?.buckets ?? [];
  } catch {
    return { blocked: false };
  }
  const known = buckets.filter((b) => typeof b.remaining_fraction === "number");
  if (known.length === 0) return { blocked: false };
  const lowest = known.reduce((a, b) => ((b.remaining_fraction ?? 1) < (a.remaining_fraction ?? 1) ? b : a));
  const remaining = lowest.remaining_fraction ?? 1;
  return remaining <= 0 ? { blocked: true, resetAt: lowest.reset_time, remaining } : { blocked: false, remaining };
}
