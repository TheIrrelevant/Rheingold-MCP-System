/*
 * ---metadata---
 * type: test
 * @description: Checks workspace catalog discovery and the session persona gate.
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { frontmatterValue, listPersonas, listSkillNames, skillsByGroup, workspaceRootFromModule } from "./testkit/catalog.test.ts";
import { beginSession, resetSession, selectPersona } from "./testkit/session.test.ts";

const root = workspaceRootFromModule(dirname(fileURLToPath(import.meta.url)));
/** The private workspace has the skills, host configs and plan these tests read; the public copy skips them. */
const LIVE = existsSync(join(root, ".agents/skills/blender")) && existsSync(join(root, ".cursor/mcp.json"));
const live = { skip: LIVE ? false : "live workspace only" };

test("catalog lists root and workspace skills", live, () => {
  const personas = listPersonas(root).map((persona) => persona.id);
  assert.ok(personas.includes("root"));
  assert.ok(listSkillNames(root).includes("text-to-blender"));
  const groups = skillsByGroup(root);
  assert.ok(groups.blender.includes("text-to-blender"));
  assert.ok(groups.krea.includes("krea-use"));
  assert.deepEqual([...groups.spawn].sort(), ["spawn-claude", "spawn-codex", "spawn-google", "spawn-subagent"]);
});

test("persona_select waits for session_begin", live, () => {
  resetSession();
  assert.throws(() => selectPersona(root, "engineer"), /session_begin/);
  const begun = JSON.parse(beginSession(root, "grok", "grok-4.7")) as { ready: boolean; mcpServers: string[]; personas: Array<{ id: string; role: string }> };
  assert.equal(begun.ready, false);
  const lean = JSON.parse(beginSession(root, "claude", "claude-opus-5-5", true)) as { memory: string; preferences: string };
  assert.match(lean.memory, /Already in context/);
  assert.match(lean.preferences, /# User Preferences/);
  beginSession(root, "grok", "grok-4.7");
  assert.ok(begun.mcpServers.includes("blender"));
  assert.deepEqual(begun.personas.find((persona) => persona.id === "root"), { id: "root", role: "Senior Developer" });
  const selected = JSON.parse(selectPersona(root, "root")) as { ready: boolean; persona: string; identity: string; plan: { file: string; exists: boolean; text: string; recurring: { today: string; due: unknown[] } } };
  assert.equal(selected.plan.file, "masterplan.md");
  assert.equal(selected.plan.exists, true);
  assert.match(selected.plan.text, /## \S* ?Now/u);
  assert.match(selected.plan.text, /## \S* ?Daily Jobs/u);
  assert.match(selected.plan.recurring.today, /^\d{4}-\d{2}-\d{2} [a-z]{3}$/);
  assert.equal(selected.ready, true);
  assert.equal(selected.persona, "root");
  assert.match(selected.identity, /Senior Developer/);
});

test("frontmatter names drop YAML quotes", () => {
  assert.equal(frontmatterValue('name: "social-media-manager"\n', "name"), "social-media-manager");
  assert.equal(frontmatterValue("name: 'x-twitter-growth'\n", "name"), "x-twitter-growth");
  assert.equal(frontmatterValue("name: plain\n", "name"), "plain");
});

test("vendored skill names have no quotes", live, () => {
  const groups = skillsByGroup(root);
  assert.ok(groups.social.includes("social-media-manager"));
  assert.ok(Object.values(groups).flat().every((name) => !/["']/.test(name)));
});
