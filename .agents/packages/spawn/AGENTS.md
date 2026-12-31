---
type: package-guide
description: Purpose, profile, public API, dependencies, file map, and test command of @rheingold/spawn.
profile: C
layer: business
kind: library
last-updated: 2026-12-31
last-model: claude-opus-5-6
last-change: "Pi removed"
---

# @rheingold/spawn

## Purpose

Spawns subagents on other model families (Codex, Claude, Gemini through Antigravity `agy`) for the rheingold MCP, with the workspace subagent protocol applied. A child runs locally in the workspace, loads `MEMORY.md`, its persona, the hooks, and the rheingold MCP itself, does one task, and reports back. Children can be resumed with their context.

## Public API

- `createSpawner(provider | providers[], workspace, personaExists)` returns `spawn`, `resume`, `models` (each with `included`), `status` (the login of every provider).
- `Provider` contract (`src/provider.ts`): id, model `rules`, startup style, models, status, spawn, resume. Add a model family by writing one provider; nothing else changes.
- `@rheingold/spawn/codex` exports `codexProvider` (`codex/<slug>`, ChatGPT subscription, or the OpenRouter key with the profile; there also the models of `OPENROUTER_MODELS`, e.g. `codex/deepseek/deepseek-v4.1-flash-1214`); `@rheingold/spawn/claude` exports `claudeProvider` (`claude/<alias>`, Claude subscription). `routeModel(providers, model)` picks a provider by model prefix; an id no provider takes, or none, throws. ADR 0017 and ADR 0018 amendment 1 (rheingold).
- `@rheingold/spawn/agy` exports `agyProvider` (id and log name `google`; Gemini models only, `claude-*` refused; default `gemini-helium-high`; quota check through `agy usage --json` before every run; child env drops `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_GENAI_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS` and sets `RHEINGOLD_CHILD`), `agyEnv`, `GOOGLE_KEYS`. ADR 0018 (rheingold).
- Routes (`src/routes.ts`, pure, ADR 0018): `familyOf(model)` (`claude/`, `gpt/`, `gemini/`, anything else has no family; `codex/` is an alias of `gpt/`), `parseRoutes(text)` of `.agents/spawn-routes.md` (the MCP reads the file), `resolveRoute(table, model)` -> route, cap and provider-form model, or a refusal for an unbuilt route or a model without a family (`NO_ROUTE`); `BUILT_ROUTES`, `DEFAULT_ROUTES`, `FAMILY_NAME`, `switchSentence(family, route)`.
- Failures (`src/failure.ts`, pure): `classify(provider, { text, stderr, code, agyError })` -> `{ reason, raw, resetAt? }` with `ReasonClass` `login-missing`, `subscription-ended`, `quota-reached`, `rate-limited`, `model-unavailable`, `cap-reached`, `hooks-not-fired`, `timeout`, `unknown`; `parseAgyError`, `resetOf`. `RunOutcome.failure` carries it; no provider falls back to another model.
- `personaMarker`, `parsePersonaMarker`: the `[rheingold persona=<id>]` marker the session gate reads.
- `runMarker`, `parseRunMarker`: the `[rheingold task=<id> model=<id>]` line of a child that is started for a task of the gate engine (`taskId` of `spawn` and `resume`). It is read only in the line after the first persona marker; without a task the prompt has none (GAT-07b, ADR 0022 amendment 2, rheingold).

## Protocol

1. Local runtime, `cwd` = workspace.
2. The prompt carries the persona marker. Codex, Claude and google (agy) children (`startup: "marker"`) skip `session_begin` / `persona_select`: the marker locks the persona, the prompt names the real provider and model.
3. The child does not spawn, commit, push, write handoffs, or run session end. The parent does.
4. Models: the provider's `rules` (default model, included models). Codex and Claude: all their models are included (subscriptions; the child env drops OPENAI / ANTHROPIC keys, `status()` requires the subscription login; Claude's list cost is never `chargedCents`). A model outside the rules needs `allowPaid`; the rheingold MCP never passes it. There is no default provider: a run names its model.
5. Nested spawn is refused through `RHEINGOLD_SPAWNER_PID`.
6. Pi and the Free family are gone since 2026-12-31 (ADR 0018 amendment 1). A child that ran there cannot be resumed; its log lines stay readable.
7. Credentials: the OpenRouter key of the Codex profile (`providers/openrouter-key.ts`) comes from the env or, for hosts started without it, from the user's interactive zsh; it is passed in the child env only. No browser login.

8. Resume keeps the original persona, mode and provider. The spawner's own record comes first; after a server restart the caller passes `origin` (persona, provider, mode, task of the child's first logged run, REL-02 AC3), which counts only on that provider. The resume prompt starts with the persona marker, so a child whose session state is gone is locked again. Without a record or a logged mode a child resumes in plan mode, never agent. `requestedModel` in the outcome is the catalog id asked for (`claude/haiku`), `modelId` the release that ran; a resume uses the first (REL-03 AC1); the MCP refuses a child with neither a record nor a logged persona (`unknown-session`). The MCP uses modelFor(agentId) for the Claude budget check when a follow-up omits its model.
9. Both turns request Turkish reports. Claude Haiku is pinned to claude-haiku-5-5 and an unverified or different reported model fails the run.
10. agy children run `agy --output-format json --mode <plan|accept-edits> --model <id> [--conversation <id>] -p <prompt>` (prompt last; never `--effort` or `--dangerously-skip-permissions`); resume by `conversation_id`. `status()` = `agy login --status`; a missing fraction or failed quota fetch means proceed. agy has no tool-disallow flag: the rheingold `spawn-guard` hook rule denies spawn, resume, handoff and session end in a `RHEINGOLD_CHILD` process. Known gap: Antigravity fails open on a hook error (ADR 0018 point 8, shipped with the user's approval). A run that ends `SUCCESS` with a blank `response` (agy cancelled it, seen after a permission refused in plan mode) is an error of class `unknown`, not `finished` (SMF-05).
11. Every CLI run keeps the last 4 kB of stderr (`cli-run.ts`) so a failure has its raw text.
12. Every run (all providers use `runCli`) settles once, at the latest at its timeout plus two graces of 10 s: SIGTERM, then SIGKILL, then a result without waiting for `close`. After a normal exit, pipes held by another process are awaited for one grace. Only the started child is signalled, never its process group: a grandchild may survive and is named in the error note (`cleanup`). A child stopped at the timeout can be resumed when its id is known: Claude gets it before the start (`--session-id`), Codex names it at the start of its stream; agy prints it only with its result, so such a run stays `unknown` (BUG-05).
13. A stream error is final only when the CLI says so: Codex `turn.failed`. An earlier error followed by a completed answer ends as `finished` (REL-01).

## Architecture

Profile C library (`.agents/architecture/RULE.md` 5): protocol and model policy behind the `Provider` port, one adapter per provider. `src/index.ts` only re-exports; `check:arch` runs arch-check. Stated exception: `policy.ts` reads `process.env` / `process.pid` through default parameters (the nested-spawn guard); callers can inject them, so it stays as reviewed.

## Adapters

- `src/providers/openrouter-key.ts`
- `src/providers/cli-run.ts`
- `src/providers/codex.ts`
- `src/providers/claude.ts`
- `src/providers/agy.ts`
- `src/providers/agy-parse.ts`

## Dependencies

- `codex` CLI (codex-cli 0.177.3, `~/.local/bin/codex`, ChatGPT login).
- `claude` CLI (Claude Code, `~/.local/bin/claude`, claude.ai login).
- `agy` CLI (Antigravity 1.6.1, Google login).

## File Map

- `src/provider.ts` - provider contract
- `src/policy.ts` - model resolution by provider rules, nested-spawn guard
- `src/prompt.ts` - child and resume prompts, persona marker
- `src/spawner.ts` - createSpawner (protocol on any provider)
- `src/index.ts` - public exports (re-exports only)
- `src/providers/openrouter-key.ts` - the OpenRouter key for the Codex profile
- `src/providers/cli-run.ts` - shared CLI child runner (bounded settle, cleanup result), subscription env
- `src/providers/codex.ts` - Codex CLI provider (`codex exec --json`)
- `src/providers/claude.ts` - Claude Code CLI provider (`claude -p --output-format json`)
- `src/providers/agy.ts` - Antigravity provider `google` (env, quota check, run, resume)
- `src/providers/agy-parse.ts` - pure agy parts (rules, model list, args, first-message preamble, result, tokens, error, quota)
- `src/routes.ts` - family of a model id, route table parse and resolve, switch sentence
- `src/failure.ts` - failure classes from recorded CLI output, reset time
- `src/cli-providers.test.ts` - Codex / Claude args, parsing, env and routing tests
- `src/agy.test.ts` - agy args, parsing, env, quota and model rules
- `src/routes.test.ts` - families, table parse, resolve, the shipped table
- `src/failure.test.ts` - reason classes from recorded strings
- `src/spawn.test.ts` - tests with a fake provider
- `src/provider.test.ts` - Provider contract on the fake and the Codex provider (static parts)
- `src/gat-07b.test.ts` - the run marker in its place and nowhere else
- `src/rel-01.test.ts` - bounded settle and recovered or terminal stream errors, with fake CLIs (REL-01)
- `src/agy-preamble.test.ts` - read-first preamble of a new agy child, rule-file line of the marker prompt per provider (SWP-04 AC5)
- `src/agy-preamble-review1.test.ts` - no preamble on an agy resume, the one prompt site in agy.ts, Codex shares RULES_PREAMBLE (SWP-04 review 1)

## Test

`npm test` and `npm run check:arch` in this folder.
