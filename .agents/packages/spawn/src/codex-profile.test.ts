/*
 * ---metadata---
 * type: test
 * @description: Codex children on the OpenRouter profile of the Codex CLI: the profile file decides, the flag stands before exec, the model id becomes openai/<slug>; without the profile the call is the one of the ChatGPT plan.
 * @depends: providers/codex.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { codexArgs, codexProfile } from "./providers/codex.ts";

const request = { modelId: "codex/gpt-6.2-astra", mode: "plan" as const, prompt: "review", cwd: "/w" };

test("the profile file decides whether a child runs on OpenRouter", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-home-"));
  assert.equal(codexProfile(home), undefined);
  writeFileSync(join(home, "openrouter.config.toml"), 'model_provider = "openrouter"\n');
  assert.equal(codexProfile(home), "openrouter");
});

test("with the profile the flag stands before exec and the model has its OpenRouter id, also in a resume", () => {
  for (const thread of [undefined, "t-1"]) {
    const args = codexArgs(request, thread, "openrouter");
    assert.deepEqual(args.slice(0, 3), ["-p", "openrouter", "exec"]);
    assert.equal(args[args.indexOf("-m") + 1], "openai/gpt-6.2-astra");
  }
  const full = codexArgs({ ...request, modelId: "codex/openai/gpt-6.2-astra" }, undefined, "openrouter");
  assert.equal(full[full.indexOf("-m") + 1], "openai/gpt-6.2-astra", "a full id is not prefixed twice");
});

test("without the profile the call stays the one of the ChatGPT plan", () => {
  const args = codexArgs(request);
  assert.equal(args[0], "exec");
  assert.equal(args[args.indexOf("-m") + 1], "gpt-6.2-astra");
});
