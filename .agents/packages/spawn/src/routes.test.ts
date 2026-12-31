/*
 * ---metadata---
 * type: test
 * @description: Spawn routes by family: family of a model id (codex/ alias, bare words, none for anything else), table parsing (defaults, caps, junk rows), provider-form model ids per built route, refusal of a model without a family and of an unbuilt route with the switch sentence, and the shipped .agents/spawn-routes.md table.
 * @depends: routes.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_ROUTES, familyOf, parseRoutes, resolveRoute } from "./routes.ts";

test("familyOf: family prefixes, codex alias, bare words, everything else has no family", () => {
  assert.deepEqual(familyOf("gpt/gpt-6.3-astra"), { family: "gpt", rest: "gpt-6.3-astra" });
  assert.deepEqual(familyOf("codex/gpt-6-luna"), { family: "gpt", rest: "gpt-6-luna" });
  assert.deepEqual(familyOf("claude/haiku"), { family: "claude", rest: "haiku" });
  assert.deepEqual(familyOf("Gemini/gemini-helium-high"), { family: "gemini", rest: "gemini-helium-high" });
  assert.deepEqual(familyOf("gpt"), { family: "gpt", rest: "" });
  assert.deepEqual(familyOf("openrouter/x:free"), { rest: "openrouter/x:free" });
  assert.deepEqual(familyOf("openai-codex/gpt-6.3-astra"), { rest: "openai-codex/gpt-6.3-astra" }, "only the whole first part is a family");
  assert.deepEqual(familyOf(undefined), { rest: "" });
});

const TABLE = `
| Family | Route | Cap USD / month | Since | By |
|---|---|---|---|---|
| Claude | claude | - | 2026-12-19 | the user |
| GPT | openrouter | 20 | 2027-01-10 | the user |
| Bogus | x | - | - | - |
| Free | pi | - | 2026-12-19 | the user |
| Gemini | Google | - | - | - |
`;

test("parseRoutes: rows override defaults, caps parse, junk and missing rows keep defaults", () => {
  const t = parseRoutes(TABLE);
  assert.deepEqual(t.gpt, { route: "openrouter", capUsd: 20 });
  assert.deepEqual(t.claude, { route: "claude" });
  assert.deepEqual(t.gemini, { route: "google" });
  assert.deepEqual(Object.keys(t).sort(), ["claude", "gemini", "gpt"], "PIR-01: an old Free row is junk");
  assert.deepEqual(parseRoutes(undefined), DEFAULT_ROUTES);
  assert.deepEqual(parseRoutes(""), DEFAULT_ROUTES);
});

test("resolveRoute: provider-form model ids on today's routes", () => {
  const ok = (model: string | undefined) => {
    const r = resolveRoute(DEFAULT_ROUTES, model);
    assert.ok(r.ok);
    return r.providerModel;
  };
  assert.equal(ok("gpt/gpt-6.3-astra"), "codex/gpt-6.3-astra");
  assert.equal(ok("codex/gpt-6-luna"), "codex/gpt-6-luna");
  assert.equal(ok("gpt"), "codex");
  assert.equal(ok("claude/opus"), "claude/opus");
  assert.equal(ok("claude"), "claude");
  assert.equal(ok("gemini/gemini-4-neon-low"), "gemini/gemini-4-neon-low");
  assert.equal(ok("gemini"), "gemini");
});

test("PIR-01: no model and a model without a family are refused, nothing is guessed", () => {
  for (const model of [undefined, " ", "openrouter/x:free", "free", "pi"]) {
    const r = resolveRoute(DEFAULT_ROUTES, model);
    assert.deepEqual([r.ok, r.family, r.route], [false, undefined, "none"], String(model));
    if (!r.ok) assert.match(r.reason, /Nothing was started\. Name one as claude\/<alias>, gpt\/<model> or gemini\/<model>/);
  }
});

test("resolveRoute: an unbuilt route is refused with the switch sentence, never a fallback", () => {
  const r = resolveRoute(parseRoutes(TABLE), "gpt/gpt-6.3-astra");
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.family, "gpt");
    assert.equal(r.route, "openrouter");
    assert.match(r.reason, /not built yet/);
    assert.match(r.reason, /GPT -> codex/);
  }
});

test("the shipped route table parses to today's routes", { skip: "needs the private workspace" }, () => {
  const text = readFileSync(new URL("../../../spawn-routes.md", import.meta.url), "utf8");
  assert.deepEqual(parseRoutes(text), DEFAULT_ROUTES);
});
