/*
 * ---metadata---
 * type: app-source
 * @description: google provider (ADR 0018 point 8): Gemini children through headless `agy -p --output-format json` on the login of agy (agy login), in the workspace so the rheingold hooks run (proven SMF-02). Login check `agy login --status`, quota check `agy usage --json` before every run (unknown = proceed), Google API keys dropped from the child env, RHEINGOLD_CHILD set, resume by conversation id, failures classified from the AGY_ERROR line. Child tool limits come from the rheingold hook (agy has no disallow flag).
 * @layer: infra
 * @depends: node:child_process, node:os, node:path, providers/cli-run.ts, providers/agy-parse.ts, provider.ts, failure.ts
 * last-updated: 2026-12-20
 * last-model: claude-opus-5-5
 * last-change: a new child gets the read-first preamble, set in run() from the conversation id (SWP-04 AC5, review 1 F2)
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { classify } from "../failure.ts";
import type { Provider, RunOutcome, RunRequest } from "../provider.ts";
import { AGY_RULES, agyArgs, agyError, agyRunPrompt, agyTokens, GEMINI_PREFIX, parseAgyModels, parseAgyResult, parseQuota } from "./agy-parse.ts";
import { runCli, subscriptionEnv } from "./cli-run.ts";

const AGY = process.env.RHEINGOLD_AGY ?? join(homedir(), ".gemini", "bin", "agy");
const TIMEOUT_MS = Number(process.env.RHEINGOLD_AGY_TIMEOUT_MS ?? 20 * 60_000);

/** Keys that would move agy from the account login to API billing. */
export const GOOGLE_KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS"];

export function agyEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out = subscriptionEnv(env);
  for (const key of GOOGLE_KEYS) delete out[key];
  return out;
}

/** A run that did not start: the quota check found a Gemini bucket at 0. */
function quotaStop(request: Pick<RunRequest, "modelId">, resetAt: string | undefined): RunOutcome {
  const raw = `Gemini quota at 0% (agy usage)${resetAt ? `, resets ${resetAt}` : ""}`;
  return {
    agentId: "unknown",
    runId: `unknown@${Date.now()}`,
    status: "error",
    error: raw,
    failure: { reason: "quota-reached", raw, ...(resetAt ? { resetAt } : {}) },
    modelId: request.modelId,
    durationMs: 0,
    billedTokens: 0
  };
}

async function run(request: Pick<RunRequest, "modelId" | "mode" | "prompt" | "cwd">, conversationId?: string): Promise<RunOutcome> {
  const usage = spawnSync(AGY, ["usage", "--json"], { encoding: "utf8", env: agyEnv(), timeout: 20_000 });
  const quota = parseQuota(usage.stdout ?? "");
  if (quota.blocked) return quotaStop(request, quota.resetAt);

  const lines: string[] = [];
  const r = await runCli(AGY, agyArgs({ ...request, prompt: agyRunPrompt(request.prompt, conversationId) }, conversationId), request.cwd, TIMEOUT_MS, (line) => lines.push(line), agyEnv());
  const out = parseAgyResult(lines.join("\n"));
  const plain = lines.join("\n").trim() || r.stderr.trim();
  const error = r.killed ?? (out ? agyError(out) : plain || `agy printed no result (exit ${r.code})`) ?? (r.code ? `agy exit ${r.code}` : undefined);
  const id = out?.conversation_id || conversationId || "unknown";
  const tokens = agyTokens(out);
  return {
    agentId: id,
    runId: `${id}@${Date.now()}`,
    status: error ? "error" : "finished",
    result: error ? undefined : out?.response,
    error,
    failure: error ? classify("google", { text: out?.error || error, stderr: r.stderr, code: r.code, killed: r.killed }) : undefined,
    modelId: request.modelId,
    durationMs: r.durationMs,
    usage: { totalTokens: tokens, geminiRemaining: quota.remaining },
    billedTokens: tokens
  };
}

export const agyProvider: Provider = {
  id: "google",
  prefix: GEMINI_PREFIX,
  rules: AGY_RULES,
  startup: "marker",
  async models() {
    const out = spawnSync(AGY, ["models"], { encoding: "utf8", env: agyEnv(), timeout: 60_000 });
    return parseAgyModels(out.stdout ?? "");
  },
  async status() {
    const out = spawnSync(AGY, ["login", "--status"], { encoding: "utf8", env: agyEnv(), timeout: 15_000 });
    return { loggedIn: out.status === 0 };
  },
  spawn: (request) => run(request),
  resume: (agentId, prompt, cwd, modelId, mode = "plan") => run({ prompt, cwd, modelId, mode }, agentId)
};
