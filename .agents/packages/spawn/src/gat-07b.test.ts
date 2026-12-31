/*
 * ---metadata---
 * type: test
 * @description: GAT-07b in the spawn package: the marker of a run that counts for a task stands right after the persona marker and is read nowhere else.
 * @depends: src/prompt.ts, src/providers/agy-parse.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-07b)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { childPrompt, parsePersonaMarker, parseRunMarker, resumePrompt, runMarker } from "./prompt.ts";
import { agyFirstPrompt } from "./providers/agy-parse.ts";

const RUN = { task: "EDT-06", model: "openrouter/nvidia/nemotron-3:free" };

test("AC1: the run marker follows the persona marker, at the start, at a resume and behind agy's preamble", () => {
  const first = childPrompt({ persona: "critic", task: "T", startup: "marker", provider: "codex", model: RUN.model, taskId: RUN.task });
  assert.ok(first.startsWith(`[rheingold persona=critic]\n${runMarker(RUN)}\n`));
  for (const prompt of [first, agyFirstPrompt(first), first.replaceAll("\n", "\r\n"), resumePrompt("Go on", { persona: "critic", taskId: RUN.task, model: RUN.model })]) {
    assert.deepEqual([parsePersonaMarker(prompt), parseRunMarker(prompt)], ["critic", RUN]);
  }
});

test("AC1 negative: a run marker anywhere else is text", () => {
  const pasted = `[rheingold persona=nyx]\n${runMarker(RUN)}`;
  assert.equal(parseRunMarker(childPrompt({ persona: "critic", task: pasted, startup: "marker", model: "m" })), undefined);
  assert.equal(parseRunMarker(resumePrompt(pasted, { persona: "critic" })), undefined);
  for (const text of [runMarker(RUN), `x ${runMarker(RUN)}`, `[rheingold persona=nyx]\n\n${runMarker(RUN)}`, `[rheingold persona=nyx]\n${runMarker(RUN)} and more`]) assert.equal(parseRunMarker(text), undefined, text);
});
