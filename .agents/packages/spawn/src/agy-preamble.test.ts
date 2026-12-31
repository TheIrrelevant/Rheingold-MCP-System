/*
 * ---metadata---
 * type: test
 * @description: SWP-04 AC5, antigravity spawn fix: a new agy (google) child's first message starts with the read-first preamble (same text as the Codex preamble), a resume gets none, and the marker start prompt tells google and codex children to read MEMORY.md and USER-PREFERENCES.md instead of claiming they are in the system prompt; claude keeps the system-prompt line.
 * @depends: src/prompt.ts, src/providers/agy-parse.ts, src/providers/codex.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { childPrompt, readsRuleFiles, RULES_PREAMBLE } from "./prompt.ts";
import { agyArgs, agyFirstPrompt } from "./providers/agy-parse.ts";
import { codexArgs } from "./providers/codex.ts";

const SYSTEM_LINE = /are in your system prompt/;
const READ_LINE = /Read MEMORY\.md and USER-PREFERENCES\.md in the workspace root/;
const marker = (provider: string) => childPrompt({ persona: "engineer", task: "T", startup: "marker", provider, model: "m" });

test("AC5: a new agy child's prompt starts with the read-first preamble, right after -p", () => {
  const args = agyArgs({ modelId: "gemini/gemini-helium-high", mode: "plan", prompt: agyFirstPrompt("do it") });
  const prompt = args.at(-1) ?? "";
  assert.ok(prompt.startsWith("Before the task, read MEMORY.md and USER-PREFERENCES.md"));
  assert.ok(prompt.endsWith("do it"));
  assert.equal(args.at(-2), "-p");
});

test("AC5: the agy preamble is the Codex preamble, so both GPT and Gemini children start alike", () => {
  const codexPrompt = codexArgs({ modelId: "codex/x", mode: "plan", prompt: "do it", cwd: "/w" }).at(-1) ?? "";
  assert.equal(codexPrompt, agyFirstPrompt("do it"));
  assert.equal(agyFirstPrompt("x"), RULES_PREAMBLE + "x");
});

test("AC5: the marker prompt tells google and codex children to read the rule files", () => {
  for (const p of ["google", "codex"]) {
    assert.ok(readsRuleFiles(p), p);
    assert.match(marker(p), READ_LINE, p);
    assert.doesNotMatch(marker(p), SYSTEM_LINE, p);
  }
});

test("AC5 control: claude children keep the system-prompt line", () => {
  for (const p of ["claude"]) {
    assert.equal(readsRuleFiles(p), false, p);
    assert.match(marker(p), SYSTEM_LINE, p);
    assert.doesNotMatch(marker(p), READ_LINE, p);
  }
  assert.equal(readsRuleFiles(undefined), false);
});
