/*
 * ---metadata---
 * type: app-source
 * @description: Spawner port over @rheingold/spawn (the only file that imports the package): Codex, Claude and google (agy) providers; the model id names the family and the route table (.agents/spawn-routes.md, read per call) picks the provider (ADR 0018, SMF-03 decision 4). A run that cannot start or stops comes back as status "failed" with reason class, raw text, reset time and the switch sentence, never a fallback; caller mistakes (unknown persona, empty task, no model family, unknown model, nested spawn) still throw. allowPaid is always false (ADR 0017).
 * @layer: external
 * @depends: @rheingold/spawn, features/spawn/logic/ports.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi and the Free family removed (PIR-01)
 */
import { createSpawner, isChildId, parseRoutes, resolveRoute, switchSentence, type Family, type Provider, type Resolved } from "@rheingold/spawn";
import { agyProvider } from "@rheingold/spawn/agy";
import { claudeProvider } from "@rheingold/spawn/claude";
import { codexProvider } from "@rheingold/spawn/codex";
import type { RouteSource, RunReport, Spawner } from "./logic/ports.ts";

type Route = Pick<Resolved, "family" | "route">;

/** Switching a route helps only where the request named a family. */
const switchHintOf = ({ family }: Route): Pick<RunReport, "switchHint"> => (family ? { switchHint: switchSentence(family as Family) } : {});

/** A failed run in the shape spawn_agent returns (ADR 0018 point 5). */
function failed(route: Route, persona: string | undefined, modelId: string | undefined, reason: string, raw: string): RunReport {
  return {
    status: "failed",
    persona,
    modelId,
    family: route.family,
    route: route.route,
    provider: route.route,
    failure: { reason, raw },
    ...switchHintOf(route)
  };
}

/** Provider error -> failed with its failure class; a finished run passes through. Either way the route is stamped. */
function stamp(route: Route, out: RunReport & { error?: string; usage?: Record<string, unknown> }): RunReport {
  // A subscription CLI's list price is an estimate only, never a charge (ADR 0017 rule 3, ADR 0018 point 6).
  const listed = out.usage?.listCostUsd ?? out.usage?.costUsd;
  const estimatedUsd = typeof listed === "number" && listed > 0 ? listed : undefined;
  const base = { ...out, family: route.family, route: route.route, provider: route.route, ...(estimatedUsd ? { estimatedUsd } : {}) };
  if (out.status !== "error" && out.status !== "failed") return base;
  const failure = out.failure ?? { reason: "unknown", raw: out.error ?? "error" };
  // The session of a child that ran out of time is there; only its report is missing.
  const kept = failure.reason === "timeout" && isChildId(out.agentId);
  const resumeHint = kept ? `The child is kept: call spawn_resume with agentId ${out.agentId} and ask it for its report with what it has.` : undefined;
  return { ...base, status: "failed", failure, ...switchHintOf(route), ...(resumeHint ? { resumeHint } : {}) };
}

/** A missing login is a route failure, not a caller mistake: it becomes a failed result. */
async function guard(route: Route, persona: string | undefined, modelId: string | undefined, run: () => Promise<RunReport>, resuming = false): Promise<RunReport> {
  try {
    return stamp(route, await run());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/^No credentials for /.test(message)) return failed(route, persona, modelId, "login-missing", message);
    // An older log line may name a release the catalog does not list; it is not replayed and no other model is guessed (REL-03 AC1).
    if (resuming && /^Unknown model /.test(message)) {
      return { ...failed(route, persona, modelId, "model-unavailable", `${message} Nothing was started. Name one of them as model in spawn_resume.`), switchHint: undefined };
    }
    throw error;
  }
}

/** A child nobody can identify: neither the spawner's record nor its first logged run names a persona that still exists (REL-02 AC3, audit C4). */
function unknownChild(route: Route, agentId: string, model: string | undefined): RunReport {
  const raw = `No record or log names an existing persona for child ${agentId}; nothing was started. Start a new child with spawn_agent and put the context it needs into the task.`;
  // Switching the family's route would not help here.
  return { ...failed(route, "resume", model, "unknown-session", raw), switchHint: undefined };
}

/** codex/, claude/ and gemini/ name the provider; there is no default (ADR 0017, ADR 0018 amendment 1). */
const PROVIDERS: Provider[] = [codexProvider, claudeProvider, agyProvider];

/** `personaExists` rejects unknown personas before any spend; `routes` returns the route table text; `providers` is replaced only in tests. */
export function createChildSpawner(root: string, personaExists: (id: string) => boolean, routes: RouteSource, providers = PROVIDERS): Spawner {
  const spawner = createSpawner(providers, root, personaExists);
  const resolve = (model: string | undefined) => resolveRoute(parseRoutes(routes()), model);
  // No-extra-cost rule: allowPaid is never true. Subscriptions count as included.
  return {
    modelFor: spawner.modelFor,
    personaFor: spawner.personaFor,
    routeOf: (model) => {
      const r = resolve(model);
      if (!r.family) return undefined;
      return { family: r.family, route: r.route, ...(r.ok && r.capUsd ? { capUsd: r.capUsd } : {}) };
    },
    spawn: async (input) => {
      const r = resolve(input.model);
      if (!r.ok) {
        if (!r.family) throw new Error(r.reason);
        return failed(r, input.persona, input.model, "unknown", r.reason);
      }
      return guard(r, input.persona, r.providerModel, () => spawner.spawn({ ...input, model: r.providerModel, allowPaid: false }));
    },
    resume: async (agentId, message, model, logged, taskId) => {
      const recorded = spawner.modelFor(agentId);
      const r = resolve(model ?? recorded);
      // Who the child is comes before where it runs. A persona that is gone (renamed, removed) would not lock the gate
      // again, on record or logged, so it identifies nobody.
      const persona = recorded ? spawner.personaFor(agentId) : logged?.persona;
      if (!persona || !personaExists(persona)) return unknownChild(r, agentId, model);
      if (!recorded && !model && logged) {
        // No model is guessed for it (REL-03 review 1 F3).
        const home = resolve(logged.provider === "google" ? "gemini" : logged.provider);
        const raw = `The log names no model for child ${agentId}. Nothing was started. Name one as model in spawn_resume.`;
        return { ...failed(home, persona, undefined, "model-unavailable", raw), switchHint: undefined };
      }
      // A child of a family that is gone (Free) names a model without one.
      if (!r.ok) return failed(r, persona, model, r.family ? "unknown" : "model-unavailable", r.reason);
      return guard(r, persona, r.providerModel, () => spawner.resume(agentId, message, { model: r.providerModel, allowPaid: false, origin: logged, ...(taskId ? { taskId } : {}) }), true);
    },
    models: () => spawner.models(),
    status: () => spawner.status()
  };
}
