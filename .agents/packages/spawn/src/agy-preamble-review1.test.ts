/*
 * ---metadata---
 * type: test
 * @description: SWP-04 review 1 F2 and F5: an agy resume (conversation id) gets no preamble, run() in agy.ts is the one place that sets the prompt for spawn and resume, and Codex uses the same RULES_PREAMBLE constant as agy instead of its own copy.
 * @depends: src/prompt.ts, src/providers/agy-parse.ts, src/providers/agy.ts, src/providers/codex.ts
 * last-updated: 2026-12-20
 * last-model: claude-opus-5-5
 * last-change: create (SWP-04 review 1 F2, F5)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RULES_PREAMBLE } from "./prompt.ts";
import { agyArgs, agyRunPrompt } from "./providers/agy-parse.ts";
import { codexArgs } from "./providers/codex.ts";

const source = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const AGY = source("./providers/agy.ts");

test("AC5 (review 1 F2): a new run gets the preamble, a resume keeps its context and gets none", () => {
  assert.equal(agyRunPrompt("do it"), RULES_PREAMBLE + "do it");
  assert.equal(agyRunPrompt("again", "bc17ee89"), "again");
  const resumed = agyArgs({ modelId: "gemini/x", mode: "plan", prompt: agyRunPrompt("again", "bc17ee89") }, "bc17ee89");
  assert.equal(resumed.at(-1), "again");
  assert.equal(resumed[resumed.indexOf("--conversation") + 1], "bc17ee89");
});

test("AC5 (review 1 F2): run() sets the prompt from the conversation id; spawn and resume add nothing themselves", () => {
  assert.match(AGY, /agyArgs\(\{ \.\.\.request, prompt: agyRunPrompt\(request\.prompt, conversationId\) \}, conversationId\)/);
  assert.match(AGY, /spawn: \(request\) => run\(request\),/);
  assert.match(AGY, /resume: \(agentId, prompt, cwd, modelId, mode = "plan"\) => run\(\{ prompt, cwd, modelId, mode \}, agentId\)/);
  assert.equal(AGY.match(/agyRunPrompt\(|agyFirstPrompt\(|RULES_PREAMBLE/g)?.length, 1, "one prompt site in agy.ts");
});

test("AC5 (review 1 F5): Codex takes RULES_PREAMBLE from prompt.ts, no second copy of the text", () => {
  const codex = source("./providers/codex.ts");
  assert.match(codex, /import \{ RULES_PREAMBLE \} from "\.\.\/prompt\.ts";/);
  assert.doesNotMatch(codex, /"Before the task, read MEMORY\.md/);
  assert.equal(codexArgs({ modelId: "codex/x", mode: "plan", prompt: "do it", cwd: "/w" }).at(-1), RULES_PREAMBLE + "do it");
});
