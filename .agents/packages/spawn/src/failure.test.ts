/*
 * ---metadata---
 * type: test
 * @description: Failure classes from recorded CLI output (SMF-01 step file 1c, fixtures of the 2026-12-19 agy probes, home path and email scrubbed): agy AGY_ERROR line first, exit-code wording, codex / claude wording, reset times, runner timeout, unknown fallback with raw text.
 * @depends: failure.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, parseAgyError, RAW_MAX, resetOf } from "./failure.ts";

// agy 1.6.1, `--print-timeout 1s` (probe p2, observed 2026-12-19).
const AGY_TIMEOUT_STDERR = [
  "[agy] print timeout after 1s with turn in progress; returning partial output",
  "error: print timeout after 1s with the turn still in progress; the response is partial",
  'AGY_ERROR: {"short_error":"print timeout after 1s with the turn still in progress; the response is partial","status":"DEADLINE_EXCEEDED","retryable":false,"reason":"print_timeout"}'
].join("\n");

// agy 1.6.1, `--model gemini-bogus-xyz` (probe p1, observed): JSON error field, no AGY_ERROR line, exit 1.
const AGY_BOGUS_MODEL =
  'invalid model selection (--model "gemini-bogus-xyz" --effort ""): model gemini-bogus-xyz is not recognized as a known model or custom model in settings\nAvailable models:\n  Gemini Neon (High)';

test("parseAgyError reads the last AGY_ERROR line and ignores broken JSON", () => {
  assert.deepEqual(parseAgyError(AGY_TIMEOUT_STDERR)?.status, "DEADLINE_EXCEEDED");
  assert.equal(parseAgyError("AGY_ERROR: {not json"), undefined);
  assert.equal(parseAgyError("plain stderr"), undefined);
  assert.equal(parseAgyError(undefined), undefined);
});

test("agy: structured line wins; timeout keeps the retryable flag", () => {
  const f = classify("google", { text: "print timeout after 1s with the turn still in progress; the response is partial", stderr: AGY_TIMEOUT_STDERR, code: 3 });
  assert.equal(f.reason, "timeout");
  assert.equal(f.retryable, false);
  assert.match(f.raw, /print timeout after 1s/);
});

test("agy: unknown model from the JSON error field", () => {
  const f = classify("google", { text: AGY_BOGUS_MODEL, stderr: `error: ${AGY_BOGUS_MODEL}`, code: 1 });
  assert.equal(f.reason, "model-unavailable");
  assert.equal(f.retryable, undefined);
});

test("agy: --model with a conflicting --effort is a model error (probe e)", () => {
  const text = 'invalid model selection (--model "gemini-4-neon-low" --effort "xhigh"): --model gemini-4-neon-low conflicts with --effort=xhigh';
  assert.equal(classify("google", { text, code: 1 }).reason, "model-unavailable");
});

test("agy: RESOURCE_EXHAUSTED splits on retryable; UNAUTHENTICATED is a missing login", () => {
  const line = (status: string, retryable: boolean) => `AGY_ERROR: {"short_error":"x","status":"${status}","retryable":${retryable}}`;
  assert.equal(classify("google", { stderr: line("RESOURCE_EXHAUSTED", false), code: 3 }).reason, "quota-reached");
  assert.equal(classify("google", { stderr: line("RESOURCE_EXHAUSTED", true), code: 3 }).reason, "rate-limited");
  assert.equal(classify("google", { stderr: line("UNAUTHENTICATED", false), code: 3 }).reason, "login-missing");
  assert.equal(classify("google", { text: "You are not logged into Antigravity.", code: 1 }).reason, "login-missing");
});

test("agy line is read only for the google provider", () => {
  const stderr = 'AGY_ERROR: {"short_error":"x","status":"UNAUTHENTICATED","retryable":false}';
  assert.equal(classify("codex", { stderr, code: 1 }).reason, "unknown");
});

test("codex wording (binary strings, codex-cli 0.178.0)", () => {
  assert.equal(classify("codex", { text: "Not logged in. Run `codex login` or set CODEX_API_KEY." }).reason, "login-missing");
  assert.equal(classify("codex", { text: "Your access token could not be refreshed. Please sign in again." }).reason, "login-missing");
  const quota = classify("codex", { text: "You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits. Try again at 3:05 PM." });
  assert.equal(quota.reason, "quota-reached");
  assert.equal(quota.resetAt, "3:05 PM");
  assert.equal(classify("codex", { text: "To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus." }).reason, "subscription-ended");
  assert.equal(classify("codex", { text: "Server overloaded; retry later." }).reason, "rate-limited");
  assert.equal(classify("codex", { text: "exceeded retry limit, last status: 429" }).reason, "rate-limited");
});

test("claude wording (binary strings, Claude Code 2.1.353)", () => {
  assert.equal(classify("claude", { text: "Not logged in" }).reason, "login-missing");
  const limit = classify("claude", { text: "Usage limit reached. Your limit resets at 6pm (Europe/Berlin)." });
  assert.equal(limit.reason, "quota-reached");
  assert.equal(limit.resetAt, "6pm (Europe/Berlin");
  assert.equal(classify("claude", { text: "API Error: Request rejected (429)" }).reason, "rate-limited");
  assert.equal(classify("claude", { text: "API Error: invalid model name" }).reason, "model-unavailable");
});

test("runner timeout wins over any text", () => {
  const f = classify("claude", { killed: "timeout after 1200000 ms", text: "Not logged in", code: null });
  assert.equal(f.reason, "timeout");
});

test("unmatched text stays unknown and keeps the raw words, trimmed", () => {
  const long = `Credit balance is too low ${"x".repeat(RAW_MAX * 2)}`;
  const f = classify("claude", { text: long, code: 1 });
  assert.equal(f.reason, "unknown");
  assert.equal(f.raw.length, RAW_MAX);
  assert.match(f.raw, /^Credit balance is too low/);
  assert.equal(classify("codex", { code: 2 }).raw, "exit 2");
});

test("resetOf reads the CLI's own reset phrase or nothing", () => {
  assert.equal(resetOf("Try again at 2026-12-24T10:03:18Z."), "2026-12-24T10:03:18Z");
  assert.equal(resetOf("Try again in a moment."), undefined);
  assert.equal(resetOf("no reset here"), undefined);
});
