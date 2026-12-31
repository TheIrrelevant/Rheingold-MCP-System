/*
 * ---metadata---
 * type: library-source
 * @description: The spawner of @rheingold/spawn: applies the subagent protocol (child guard, model rules, child and resume prompts, persona check) on one or more Providers; a model id prefix (`codex/`, `claude/`) picks the provider, an id no provider takes is refused (ADR 0017, ADR 0018 amendment 1).
 * @layer: business
 * @depends: policy.ts, prompt.ts, provider.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: no default provider, status of every login (PIR-01)
 */
import { assertNotChild, markSpawner, resolveModel } from "./policy.ts";
import { childPrompt, resumePrompt } from "./prompt.ts";
import type { AuthStatus, ModelInfo, Provider, RunOutcome } from "./provider.ts";

export interface SpawnInput {
  persona: string;
  task: string;
  model?: string;
  mode?: "agent" | "plan";
  allowPaid?: boolean;
  parentSession?: string;
  /** Task of the gate engine the child is started for; it reaches the hooks in the prompt. */
  taskId?: string;
}

/** The child's first logged run, for a child this process has no record of (REL-02 AC3). */
export interface ChildOrigin {
  persona: string;
  /** Id of the provider that ran it; the origin counts only there. */
  provider: string;
  /** Missing on runs logged before the mode was: such a child resumes in plan mode. */
  mode?: "agent" | "plan";
  /** Start of its first task. */
  task?: string;
}

export interface ResumeOptions {
  /** Used where the spawner's own record is missing; the record wins. */
  origin?: ChildOrigin;
  /** Overrides the model the child was spawned with. */
  model?: string;
  allowPaid?: boolean;
  /** Task the child was started for; the caller has it from its log, this process keeps none. */
  taskId?: string;
}

export interface Spawner {
  models(): Promise<Array<ModelInfo & { included: boolean }>>;
  /** The login of every provider. */
  status(): Promise<Array<AuthStatus & { provider: string }>>;
  modelFor(agentId: string): string | undefined;
  /** Persona of a child on record; the caller checks that it still exists before a resume (REL-02 AC3). */
  personaFor(agentId: string): string | undefined;
  spawn(input: SpawnInput): Promise<RunOutcome & { persona: string }>;
  resume(agentId: string, message: string, options?: ResumeOptions): Promise<RunOutcome & { persona?: string }>;
}

const LOGIN_HINT: Record<string, string> = {
  codex: "log in with `codex login` (ChatGPT account, not an API key)",
  claude: "log in with `claude auth login` (claude.ai account, not an API key)"
};

async function requireLogin(provider: Provider): Promise<void> {
  if (!(await provider.status()).loggedIn) {
    throw new Error(`No credentials for ${provider.id}: ${LOGIN_HINT[provider.id] ?? "log in"} (check with spawn_status).`);
  }
}

/** The start of a task as the resume prompt repeats it: one line, the length the MCP logs. */
const taskStart = (task: string): string => task.replace(/\s+/g, " ").trim().slice(0, 80);

/** A real agent id: providers answer "unknown" when a run never got one. */
export const isChildId = (id: string | undefined): id is string => Boolean(id) && id !== "unknown";

/** The provider a model id routes to: its prefix, else the one without a prefix. With neither nothing is guessed. */
export function routeModel(providers: Provider[], model: string | undefined): Provider {
  const wanted = model?.trim().toLowerCase() ?? "";
  const byPrefix = providers.find((p) => p.prefix && (wanted.startsWith(p.prefix) || wanted === p.prefix.slice(0, -1)));
  const found = byPrefix ?? providers.find((p) => !p.prefix);
  if (!found) throw new Error(`${wanted ? `"${model?.trim()}" names no provider` : "No model was named"}. Use one of: ${providers.map((p) => `${p.prefix}<model>`).join(", ")}.`);
  return found;
}

/**
 * Wraps a provider with the subagent protocol. `workspace` is the root the child runs in;
 * `personaExists` rejects unknown personas before any spend.
 */
export function createSpawner(providerOrList: Provider | Provider[], workspace: string, personaExists: (id: string) => boolean): Spawner {
  const providers = Array.isArray(providerOrList) ? providerOrList : [providerOrList];
  // After a restart only the origin (the child's first logged run) proves a write permission; without it a child resumes in plan mode.
  const children = new Map<string, { model: string; mode: "agent" | "plan"; persona?: string; task?: string }>();
  return {
    modelFor: (id) => children.get(id)?.model,
    personaFor: (id) => children.get(id)?.persona,
    async models() {
      const lists = await Promise.all(providers.map(async (p) => (await p.models()).map((model) => ({ ...model, included: p.rules.isIncluded(model) }))));
      return lists.flat();
    },
    status: () => Promise.all(providers.map(async (p) => ({ provider: p.id, ...(await p.status()) }))),

    async spawn(input) {
      assertNotChild();
      if (!personaExists(input.persona)) {
        throw new Error(`Unknown persona: ${input.persona}`);
      }
      if (!input.task.trim()) {
        throw new Error("A task is required.");
      }
      const provider = routeModel(providers, input.model);
      await requireLogin(provider);
      const model = resolveModel(await provider.models(), input.model, provider.rules, input.allowPaid);
      markSpawner();
      const mode = input.mode ?? "agent";
      const outcome = await provider.spawn({
        prompt: childPrompt({ ...input, startup: provider.startup, provider: provider.id, model: model.id }),
        persona: input.persona,
        modelId: model.id,
        mode,
        cwd: workspace,
        name: `rheingold-${input.persona}`
      });
      // Any run with a real agent id is a child, also a failed one: its resume keeps model and mode (spawn-agy-fixes F4).
      if (isChildId(outcome.agentId)) children.set(outcome.agentId, { model: model.id, mode, persona: input.persona, task: taskStart(input.task) });
      return { ...outcome, persona: input.persona, mode, requestedModel: model.id };
    },

    async resume(agentId, message, options = {}) {
      assertNotChild();
      if (!message.trim()) {
        throw new Error("A follow-up message is required.");
      }
      const child = children.get(agentId);
      const wanted = options.model ?? child?.model;
      const { origin } = options;
      // Persona, mode and task come from one source: the record, else the origin.
      const { persona, task, mode = "plan" } = child ?? origin ?? {};
      const provider = routeModel(providers, wanted);
      const moved = child ? provider !== routeModel(providers, child.model) : origin !== undefined && provider.id !== origin.provider;
      if (moved) {
        throw new Error("Cannot resume a child on a different provider.");
      }
      await requireLogin(provider);
      const model = resolveModel(await provider.models(), wanted, provider.rules, options.allowPaid);
      markSpawner();
      const result = await provider.resume(agentId, resumePrompt(message, { persona, task, taskId: options.taskId, model: model.id }), workspace, model.id, mode);
      // A failed resume keeps the record, so the next follow-up stays on the same model and mode (F4).
      children.set(agentId, { model: model.id, mode, persona, task });
      return { ...result, mode, requestedModel: model.id, ...(persona ? { persona } : {}) };
    }
  };
}
