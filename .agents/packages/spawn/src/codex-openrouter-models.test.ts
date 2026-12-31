/*
 * ---metadata---
 * type: test
 * @description: DeepSeek through the Codex CLI on the OpenRouter profile: the listed model resolves from the id the user's agents write and reaches the CLI unchanged; an unlisted one is refused.
 * @depends: providers/codex.ts, policy.ts, routes.ts
 * last-updated: 2026-12-26
 * last-model: claude-opus-5-6
 * last-change: create
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveModel } from "./policy.ts";
import { CODEX_RULES, OPENROUTER_MODELS, codexArgs, parseModels } from "./providers/codex.ts";
import { DEFAULT_ROUTES, resolveRoute } from "./routes.ts";

const ID = "codex/deepseek/deepseek-v4.1-flash-1214";
const cache = JSON.stringify({ models: [{ slug: "gpt-6.2-sol" }] });

test("the DeepSeek model goes to the Codex CLI with its OpenRouter id", () => {
  const route = resolveRoute(DEFAULT_ROUTES, ID);
  assert.ok(route.ok);
  assert.deepEqual([route.route, route.providerModel], ["codex", ID]);
  const model = resolveModel(parseModels(cache, "gpt-6.2-sol", OPENROUTER_MODELS), route.providerModel, CODEX_RULES);
  assert.equal(model.id, ID);
  const args = codexArgs({ modelId: model.id, mode: "plan", prompt: "review", cwd: "/w" }, undefined, "openrouter");
  assert.equal(args[args.indexOf("-m") + 1], "deepseek/deepseek-v4.1-flash-1214");
});

test("without the profile it is not offered, and an unlisted model is refused", () => {
  assert.throws(() => resolveModel(parseModels(cache, "gpt-6.2-sol"), ID, CODEX_RULES), /Unknown model/);
  assert.throws(() => resolveModel(parseModels(cache, "gpt-6.2-sol", OPENROUTER_MODELS), "codex/deepseek/deepseek-v4-pro", CODEX_RULES), /Unknown model/);
});
