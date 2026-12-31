/*
 * ---metadata---
 * type: app-source
 * @description: Codex CLI provider (ADR 0017): `codex exec --json` children on the account the Codex CLI uses: the OpenRouter key when the profile ~/.codex/openrouter.config.toml is there (model ids become openai/<slug>), else the ChatGPT subscription; models from ~/.codex/models_cache.json as `codex/<slug>`, default from ~/.codex/config.toml; sandbox workspace-write (plan: read-only), approvals never, no bypass flags; resume by thread id.
 * @layer: infra
 * @depends: node:fs, node:os, node:path, node:child_process, providers/cli-run.ts, providers/openrouter-key.ts, provider.ts, policy.ts, failure.ts, prompt.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: the key reader has its own file (PIR-01)
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { classify } from "../failure.ts";
import type { ModelRules } from "../policy.ts";
import type { ModelInfo, Provider, RunOutcome, RunRequest } from "../provider.ts";
import { RULES_PREAMBLE } from "../prompt.ts";
import { runCli, subscriptionEnv } from "./cli-run.ts";
import { openRouterKey } from "./openrouter-key.ts";

const CODEX = process.env.RHEINGOLD_CODEX ?? join(homedir(), ".local", "bin", "codex");
const HOME = join(homedir(), ".codex");
const TIMEOUT_MS = Number(process.env.RHEINGOLD_CODEX_TIMEOUT_MS ?? 20 * 60_000);
export const CODEX_PREFIX = "codex/";
const OPENROUTER = "openrouter";

/** Models of other makers a child may run on through the OpenRouter profile, asked for as `codex/<id>`. Listed by hand: anything else is unknown and refused. */
export const OPENROUTER_MODELS = ["deepseek/deepseek-v4.1-flash-1214"];

/** The profile the Codex CLI runs on. The shell function that adds it is not seen by a spawned process, the file is. */
export function codexProfile(home = HOME): string | undefined {
  return existsSync(join(home, `${OPENROUTER}.config.toml`)) ? OPENROUTER : undefined;
}

/** The model in ~/.codex/config.toml, if any. */
export function configModel(toml: string): string | undefined {
  return /^model\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
}

function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** `codex/<slug>` rows from models_cache.json, then `others`; the config default also answers to "codex". */
export function parseModels(cacheJson: string, defaultSlug: string | undefined, others: string[] = []): ModelInfo[] {
  let slugs: string[] = [];
  try {
    const models = (JSON.parse(cacheJson) as { models?: Array<{ slug?: unknown }> }).models ?? [];
    slugs = models.map((m) => m.slug).filter((s): s is string => typeof s === "string" && s !== "");
  } catch {
    slugs = [];
  }
  if (defaultSlug && !slugs.includes(defaultSlug)) slugs.unshift(defaultSlug);
  return [...slugs, ...others].map((slug) => ({ id: `${CODEX_PREFIX}${slug}`, displayName: `Codex ${slug}`, aliases: slug === defaultSlug ? ["codex"] : [] }));
}

export const CODEX_RULES: ModelRules = {
  get defaultModel() {
    return `${CODEX_PREFIX}${configModel(read(join(HOME, "config.toml"))) ?? "gpt-6.3-astra"}`;
  },
  // The ChatGPT plan, or the OpenRouter key whose monthly limit OpenRouter itself enforces; OPENAI_* keys never reach the child.
  isIncluded: (model) => model.id.startsWith(CODEX_PREFIX),
  paidHint: "is not a Codex model"
};

/** The id the CLI gets; OpenRouter lists the GPT models under openai/. */
function slug(modelId: string, profile?: string): string {
  const id = modelId.startsWith(CODEX_PREFIX) ? modelId.slice(CODEX_PREFIX.length) : modelId;
  return profile === OPENROUTER && !id.includes("/") ? `openai/${id}` : id;
}

/** The workspace rules are not in a Codex child's system prompt: it reads them first (one text with agy, prompt.ts). */
const preamble = RULES_PREAMBLE;

export function codexArgs(request: Pick<RunRequest, "modelId" | "mode" | "prompt" | "cwd">, threadId?: string, profile?: string): string[] {
  const common = [...(profile ? ["-p", profile] : []), "exec", "--json", "--skip-git-repo-check", "-C", request.cwd, "-m", slug(request.modelId, profile),
    "-s", request.mode === "plan" ? "read-only" : "workspace-write", "-c", 'approval_policy="never"'];
  return threadId ? [...common, "resume", threadId, request.prompt] : [...common, preamble + request.prompt];
}

export interface CodexState {
  threadId?: string;
  text?: string;
  tokens: number;
  error?: string;
  /** Set by turn.failed: terminal, no later event clears it. */
  failed?: true;
  settled: boolean;
}

/** One line of `codex exec --json`. An `error` event may be a reconnect: a later turn.completed clears it; turn.failed is final (REL-01). */
export function feedCodex(state: CodexState, line: string): void {
  let ev: { type?: string; thread_id?: string; item?: { type?: string; text?: string }; usage?: Record<string, number>; error?: { message?: string }; message?: string };
  try {
    ev = JSON.parse(line);
  } catch {
    return;
  }
  if (ev.type === "thread.started" && ev.thread_id) state.threadId = ev.thread_id;
  if (ev.type === "item.completed" && ev.item?.type === "agent_message" && typeof ev.item.text === "string") state.text = ev.item.text;
  if (ev.type === "turn.completed") {
    state.settled = true;
    state.tokens += (ev.usage?.input_tokens ?? 0) + (ev.usage?.output_tokens ?? 0);
    if (!state.failed) delete state.error;
  }
  if (state.failed) return;
  if (ev.type === "turn.failed") state.failed = true;
  if (ev.type === "turn.failed" || ev.type === "error") state.error = ev.error?.message || ev.message || ev.type;
}

async function run(request: Pick<RunRequest, "modelId" | "mode" | "prompt" | "cwd">, threadId?: string): Promise<RunOutcome> {
  const state: CodexState = { tokens: 0, settled: false };
  const profile = codexProfile();
  const key = profile ? openRouterKey() : undefined;
  const env = { ...subscriptionEnv(), ...(key ? { OPENROUTER_API_KEY: key } : {}) };
  const r = await runCli(CODEX, codexArgs(request, threadId, profile), request.cwd, TIMEOUT_MS, (line) => feedCodex(state, line), env);
  const error = r.killed ?? state.error ?? (state.settled ? undefined : r.stderr.trim() || `codex ended before the turn completed (exit ${r.code})`);
  const id = state.threadId ?? threadId ?? "unknown";
  return {
    agentId: id,
    runId: `${id}@${Date.now()}`,
    status: error ? "error" : "finished",
    result: state.text,
    error,
    failure: error ? classify("codex", { text: state.error, stderr: r.stderr, code: r.code, killed: r.killed }) : undefined,
    modelId: request.modelId,
    durationMs: r.durationMs,
    usage: { totalTokens: state.tokens },
    billedTokens: state.tokens
  };
}

export const codexProvider: Provider = {
  id: "codex",
  prefix: CODEX_PREFIX,
  rules: CODEX_RULES,
  startup: "marker",
  async models() {
    return parseModels(read(join(HOME, "models_cache.json")), configModel(read(join(HOME, "config.toml"))), codexProfile() ? OPENROUTER_MODELS : []);
  },
  async status() {
    if (codexProfile()) return { loggedIn: Boolean(openRouterKey()) };
    const out = spawnSync(CODEX, ["login", "status"], { encoding: "utf8", env: subscriptionEnv(), timeout: 15_000 });
    return { loggedIn: out.status === 0 && /ChatGPT/i.test(`${out.stdout}${out.stderr}`) };
  },
  spawn: (request) => run(request),
  resume: (agentId, prompt, cwd, modelId, mode = "plan") => run({ prompt, cwd, modelId, mode }, agentId)
};
