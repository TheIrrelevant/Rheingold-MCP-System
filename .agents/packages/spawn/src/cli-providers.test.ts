/*
 * ---metadata---
 * type: test
 * @description: Codex and Claude providers (ADR 0017): args (sandbox / permission mode, no bypass, disallowed tools), output parsing, model lists, subscription env, and routing by model prefix in the spawner. Static parts only; no CLI is started.
 * @layer: test
 * @depends: providers/codex.ts, providers/claude.ts, providers/cli-run.ts, spawner.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLAUDE_DISALLOWED, claudeArgs, haikuError, parseClaude, realModel, tokensOf } from "./providers/claude.ts";
import { codexArgs, configModel, feedCodex, parseModels, type CodexState } from "./providers/codex.ts";
import { keepTail, STDERR_MAX, subscriptionEnv } from "./providers/cli-run.ts";
import type { Provider } from "./provider.ts";
import { routeModel } from "./spawner.ts";

test("codex args: sandbox by mode, approvals never, no bypass, resume form", () => {
  const a = codexArgs({ modelId: "codex/gpt-6.3-astra", mode: "agent", prompt: "do", cwd: "/w" });
  assert.deepEqual(a.slice(0, 7), ["exec", "--json", "--skip-git-repo-check", "-C", "/w", "-m", "gpt-6.3-astra"]);
  assert.ok(a.includes("workspace-write"));
  assert.ok(a.at(-1)?.endsWith("do") && a.at(-1)?.includes("MEMORY.md"));
  assert.ok(!a.some((x) => /bypass|danger-full-access/.test(x)));
  assert.ok(codexArgs({ modelId: "codex/x", mode: "plan", prompt: "p", cwd: "/w" }).includes("read-only"));
  const r = codexArgs({ modelId: "codex/x", mode: "agent", prompt: "again", cwd: "/w" }, "t-1");
  const plan = codexArgs({ modelId: "codex/x", mode: "plan", prompt: "again", cwd: "/w" }, "t-1");
  assert.equal(plan[plan.indexOf("-s") + 1], "read-only");
  assert.deepEqual(r.slice(-3), ["resume", "t-1", "again"]);
});

test("codex stream: thread id, last message, tokens, failure", () => {
  const s: CodexState = { tokens: 0, settled: false };
  for (const l of [
    '{"type":"thread.started","thread_id":"t-9"}', "not json",
    '{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}',
    '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":5,"output_tokens":2}}'
  ]) feedCodex(s, l);
  assert.deepEqual(s, { tokens: 12, settled: true, threadId: "t-9", text: "OK" });
  const f: CodexState = { tokens: 0, settled: false };
  feedCodex(f, '{"type":"turn.failed","error":{"message":"usage limit"}}');
  assert.equal(f.error, "usage limit");
});

test("codex models: cache slugs, config default answers to codex", () => {
  assert.equal(configModel('model = "gpt-6.3-astra"\nmodel_reasoning_effort = "medium"'), "gpt-6.3-astra");
  const m = parseModels('{"models":[{"slug":"gpt-6.2-sol"},{"slug":"gpt-6.3-astra"}]}', "gpt-6.3-astra");
  assert.deepEqual(m.map((x) => [x.id, x.aliases]), [["codex/gpt-6.2-sol", []], ["codex/gpt-6.3-astra", ["codex"]]]);
  assert.deepEqual(parseModels("broken", "gpt-x").map((x) => x.id), ["codex/gpt-x"]);
});

test("claude args and result: permission mode, disallowed tools, resume, tokens", () => {
  const a = claudeArgs({ modelId: "claude/opus", mode: "agent", prompt: "do" });
  assert.deepEqual(a.slice(0, 5), ["-p", "--output-format", "json", "--model", "opus"]);
  assert.equal(a[a.indexOf("--permission-mode") + 1], "auto");
  for (const t of ["Agent", "mcp__rheingold__spawn_agent", "mcp__rheingold__session_end"]) assert.ok(CLAUDE_DISALLOWED.includes(t) && a.includes(t));
  assert.ok(!a.some((x) => /bypass|dangerously/i.test(x)));
  assert.equal(claudeArgs({ modelId: "claude/opus", mode: "plan", prompt: "p" })[a.indexOf("--permission-mode") + 1], "plan");
  assert.deepEqual(claudeArgs({ modelId: "claude/opus", mode: "agent", prompt: "p" }, "s-1").slice(-4), ["--resume", "s-1", "--", "p"]);
  const out = parseClaude('{"result":"OK","is_error":false,"session_id":"s-2","total_cost_usd":0.006,"usage":{"input_tokens":2,"output_tokens":4,"cache_read_input_tokens":10}}');
  assert.equal(out?.session_id, "s-2");
  assert.equal(tokensOf(out?.usage), 16);
  assert.equal(parseClaude("nope"), undefined);
});

test("subscription env drops API keys and marks the child", () => {
  const env = subscriptionEnv({ OPENAI_API_KEY: "x", ANTHROPIC_API_KEY: "y", PATH: "/bin" });
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.RHEINGOLD_CHILD, "1");
  assert.equal(env.PATH, "/bin");
});

test("routing by model prefix; what no provider takes is refused (PIR-01)", () => {
  const p = (id: string, prefix?: string) => ({ id, prefix }) as unknown as Provider;
  const list = [p("codex", "codex/"), p("claude", "claude/")];
  assert.throws(() => routeModel(list, undefined), /No model was named\. Use one of: codex\/<model>, claude\/<model>/);
  assert.throws(() => routeModel(list, "openrouter/x:free"), /"openrouter\/x:free" names no provider/);
  assert.equal(routeModel([...list, p("rest")], "x").id, "rest", "a provider without a prefix takes every other id");
  assert.equal(routeModel(list, "codex/gpt-6.3-astra").id, "codex");
  assert.equal(routeModel(list, "codex").id, "codex");
  assert.equal(routeModel(list, "Claude/Opus").id, "claude");
});

test("Haiku is pinned on launch and resume, and an unverified result fails", () => {
  for (const id of [undefined, "child"]) {
    const args = claudeArgs({ modelId: "claude/haiku", mode: "plan", prompt: "p" }, id);
    assert.equal(args[args.indexOf("--model") + 1], "claude-haiku-5-5");
    assert.equal(args[args.indexOf("--permission-mode") + 1], "plan");
  }
  assert.match(haikuError("claude/haiku", "claude/claude-sonnet-5-5")!, /sonnet/);
  assert.match(haikuError("claude/haiku")!, /unknown/);
  assert.equal(haikuError("claude/haiku", "claude/claude-haiku-5-5"), undefined);
  assert.equal(haikuError("claude/opus"), undefined);
});

test("claude: the logged model is the one that ran; no advisor in a child", () => {
  const out = parseClaude('{"result":"x","modelUsage":{"claude-fable-5-2":{"inputTokens":100,"outputTokens":50},"claude-sonnet-5-5":{"inputTokens":9000,"outputTokens":300,"cacheReadInputTokens":20000}}}');
  assert.equal(realModel(out), "claude/claude-sonnet-5-5");
  assert.equal(realModel(parseClaude('{"result":"x"}')), undefined);
  const a = claudeArgs({ modelId: "claude/haiku", mode: "agent", prompt: "p" });
  assert.deepEqual(JSON.parse(a[a.indexOf("--settings") + 1]), { advisorModel: "" });
});

test("keepTail keeps the last STDERR_MAX characters of stderr", () => {
  assert.equal(keepTail("ab", "cd", 3), "bcd");
  assert.equal(keepTail("", "x".repeat(STDERR_MAX + 10)).length, STDERR_MAX);
  assert.equal(keepTail("", "AGY_ERROR: {}\n"), "AGY_ERROR: {}\n");
});
