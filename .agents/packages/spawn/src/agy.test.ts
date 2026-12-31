/*
 * ---metadata---
 * type: test
 * @description: google (agy) provider, static parts only (no agy process): Gemini-only model list (claude-* refused), print-mode args (prompt last after -p, no --effort, no bypass), JSON result and error parsing from the 2026-12-19 probe outputs, token sum, empty SUCCESS response as an error (SMF-05), quota check (0 blocks, unknown proceeds), child env without Google keys, provider contract.
 * @depends: providers/agy-parse.ts, providers/agy.ts, policy.ts
 * last-updated: 2026-12-19
 * last-model: claude-opus-5-5
 * last-change: empty SUCCESS response is an error of class unknown (SMF-05)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { classify } from "./failure.ts";
import { resolveModel } from "./policy.ts";
import { AGY_RULES, agyArgs, agyError, agyTokens, bareModel, parseAgyModels, parseAgyResult, parseQuota } from "./providers/agy-parse.ts";
import { agyEnv, agyProvider } from "./providers/agy.ts";

// `agy models`, agy 1.6.1 (2026-12-19), shortened.
const MODELS = [
  "Fetching available models...",
  "gemini-4-neon-low\tGemini Neon (Low)",
  "gemini-helium-high\tGemini Helium (High)",
  "gemini-pro-orchestrator\tOrchestrator (Carbon)",
  "claude-opus-5-5-high\tClaude Opus 5.5 (High)"
].join("\n");

test("model list: Gemini only, as gemini/<id>; claude-* is never offered", () => {
  const models = parseAgyModels(MODELS);
  assert.deepEqual(models.map((m) => m.id), ["gemini/gemini-4-neon-low", "gemini/gemini-helium-high", "gemini/gemini-pro-orchestrator"]);
  assert.equal(models[1].displayName, "Gemini Helium (High)");
  assert.throws(() => resolveModel([...models, { id: "gemini/claude-opus-5-5-high", displayName: "x", aliases: [] }], "gemini/claude-opus-5-5-high", AGY_RULES), /not a Gemini model/);
  assert.equal(resolveModel(models, undefined, AGY_RULES).id, "gemini/gemini-helium-high");
});

test("args: prompt right after -p and last; mode map; resume; never --effort or a bypass", () => {
  const args = agyArgs({ modelId: "gemini/gemini-4-neon-low", mode: "plan", prompt: "do it" });
  assert.deepEqual(args.slice(-2), ["-p", "do it"]);
  assert.equal(args[args.indexOf("--mode") + 1], "plan");
  assert.equal(args[args.indexOf("--model") + 1], "gemini-4-neon-low");
  assert.equal(agyArgs({ modelId: "gemini/x", mode: "agent", prompt: "p" })[3], "accept-edits");
  const resumed = agyArgs({ modelId: "gemini/x", mode: "plan", prompt: "p" }, "bc17ee89");
  assert.equal(resumed[resumed.indexOf("--conversation") + 1], "bc17ee89");
  for (const a of [...args, ...resumed]) assert.ok(a !== "--effort" && a !== "--dangerously-skip-permissions");
  assert.equal(bareModel("gemini/gemini-helium-high"), "gemini-helium-high");
});

// Probe d (success), p1 (bogus model), p2 (print timeout), 2026-12-19.
const OK = '{"conversation_id":"bc17ee89-7e5c-4980-9236-e89cb5237813","status":"SUCCESS","response":"done","duration_seconds":19,"num_turns":3,"usage":{"input_tokens":26713,"output_tokens":1131,"thinking_tokens":751,"cache_read_tokens":31064,"total_tokens":27844}}';
const BOGUS = '{"conversation_id":"","status":"ERROR","response":"","error":"invalid model selection (--model \\"gemini-bogus-xyz\\" --effort \\"\\"): model gemini-bogus-xyz is not recognized as a known model or custom model in settings","duration_seconds":0,"num_turns":0,"usage":{"total_tokens":0},"finished_reason":"error"}';
const CUT = '{"conversation_id":"4be64952","status":"ERROR","response":"","error":"print timeout after 1s with the turn still in progress; the response is partial","usage":{"total_tokens":0},"finished_reason":"print_timeout"}';

test("result: success has no error; error and timeout keep agy's words", () => {
  const ok = parseAgyResult(OK);
  assert.equal(agyError(ok), undefined);
  assert.equal(ok?.response, "done");
  assert.equal(agyTokens(ok), 27844 + 751);
  assert.match(agyError(parseAgyResult(BOGUS)) ?? "", /not recognized as a known model/);
  assert.match(agyError(parseAgyResult(CUT)) ?? "", /print timeout after 1s/);
  assert.equal(parseAgyResult("Error: -p took \"--output-format\" as its prompt"), undefined);
  assert.equal(agyTokens(undefined), 0);
});

// Reconstructed from the SMF-03 3j live run a4f7df5c (no stdout recorded): SUCCESS, conversation id and usage, no text.
const cancelled = (response?: string) =>
  JSON.stringify({ conversation_id: "a4f7df5c", status: "SUCCESS", ...(response === undefined ? {} : { response }), usage: { total_tokens: 29299 } });

test("SMF-05: SUCCESS with a blank or missing response is an error of class unknown; a real answer is not", () => {
  for (const response of ["", "   \n", undefined]) {
    const error = agyError(parseAgyResult(cancelled(response)));
    assert.match(error ?? "", /empty response/, JSON.stringify(response));
    assert.equal(classify("google", { text: error, stderr: "", code: 0 }).reason, "unknown");
  }
  assert.equal(agyError(parseAgyResult(cancelled("Purpose"))), undefined);
  assert.equal(agyTokens(parseAgyResult(cancelled(""))), 29299);
});

const usage = (fraction?: number) =>
  JSON.stringify({ command: { data: { groups: [
    { name: "Gemini Models", buckets: [
      { id: "gemini-weekly", window: "weekly", ...(fraction === undefined ? {} : { remaining_fraction: fraction }), reset_time: "2026-12-24T10:03:18Z" },
      { id: "gemini-5h", window: "5h", remaining_fraction: 1, reset_time: "2026-12-19T17:13:26Z" }
    ] },
    { name: "Claude and GPT models", buckets: [{ id: "3p-weekly", remaining_fraction: 0 }] }
  ] } } });

test("quota: a Gemini bucket at 0 blocks with its reset; unknown or other groups never block", () => {
  assert.deepEqual(parseQuota(usage(0)), { blocked: true, resetAt: "2026-12-24T10:03:18Z", remaining: 0 });
  assert.deepEqual(parseQuota(usage(0.835)), { blocked: false, remaining: 0.835 });
  assert.equal(parseQuota(usage(undefined)).blocked, false, "missing fraction = proceed");
  assert.deepEqual(parseQuota(""), { blocked: false }, "failed fetch = proceed");
  assert.deepEqual(parseQuota('{"command":{"data":{"groups":[]}}}'), { blocked: false });
});

test("child env drops Google keys and marks the child", () => {
  const env = agyEnv({ GEMINI_API_KEY: "k", GOOGLE_API_KEY: "k", OPENAI_API_KEY: "k", PATH: "/bin" });
  assert.equal(env.GEMINI_API_KEY, undefined);
  assert.equal(env.GOOGLE_API_KEY, undefined);
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.RHEINGOLD_CHILD, "1");
  assert.equal(env.PATH, "/bin");
});

test("provider contract: google", () => {
  assert.equal(agyProvider.id, "google");
  assert.equal(agyProvider.prefix, "gemini/");
  assert.equal(agyProvider.startup, "marker");
  assert.equal(agyProvider.rules.isIncluded({ id: agyProvider.rules.defaultModel, displayName: "", aliases: [] }), true);
});
