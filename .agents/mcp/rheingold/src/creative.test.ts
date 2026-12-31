/*
 * ---metadata---
 * type: test
 * @description: Checks the idea catalog (ideas_catalog) and the money catalog (money_catalog): full metadata, tags, outputs; index and analyses skipped.
 * last-updated: 2026-11-29
 * last-model: claude-opus-5-5
 * last-change: mode tests removed with the modes hook
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ideasCatalog, metadataOf, moneyCatalog } from "./testkit/ideas.test.ts";

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), "creative-"));
  // Idea folders come from the workspace config (pilot S5b).
  writeFileSync(join(root, "rheingold.config.json"), JSON.stringify({ ideas: "VAULT/2-Ideas", research: "VAULT/7-Pennybacker", ideaTags: 5 }));
  for (const id of ["researcher", "elizabeth"]) {
    mkdirSync(join(root, ".agents/personas", id), { recursive: true });
    writeFileSync(join(root, ".agents/personas", id, "identity.md"), `---\nname: ${id}\n---\n# ${id}\n`);
  }
  const ideas = join(root, "VAULT/2-Ideas");
  mkdirSync(join(ideas, "analysis"), { recursive: true });
  writeFileSync(join(ideas, "schattenkrone.md"), "---\ntype: idea\ndescription: >\n  Ableton based music\n  design app.\ntags: [music, ableton, application, ai, orchestral]\n---\n\nMusic Design Application\n");
  writeFileSync(join(ideas, "half.md"), "---\ndescription: Few tags.\ntags: [a, b]\n---\nBody");
  writeFileSync(join(ideas, "schattenkrone-creative.md"), "---\ntype: creative\n---\n");
  writeFileSync(join(ideas, "INDEX.md"), "---\ntype: index\n---\n");
  writeFileSync(join(ideas, "analysis/2026-10-29-analysis.md"), "---\ntype: analysis\n---\n");
  writeFileSync(join(ideas, "analysis/2026-10-30-analysis.md"), "---\ntype: analysis\n---\n");
  return root;
}


test("the idea catalog reads full metadata and skips outputs, the index and analyses", () => {
  const root = workspace();
  const catalog = ideasCatalog(root);
  assert.deepEqual(catalog.ideas.map((idea) => idea.slug), ["half", "schattenkrone"]);
  const s = catalog.ideas[1];
  assert.equal(s.metadata.description, "Ableton based music design app.");
  assert.deepEqual(s.tags, ["music", "ableton", "application", "ai", "orchestral"]);
  assert.equal(s.summary, "Music Design Application");
  assert.equal(s.creative, "VAULT/2-Ideas/schattenkrone-creative.md");
  assert.equal(s.planning, undefined);
  assert.deepEqual(catalog.tagWarnings, ["half: 2 tags (rule: exactly 5)"]);
  assert.equal(catalog.latestAnalysis, "VAULT/2-Ideas/analysis/2026-10-30-analysis.md");
  assert.deepEqual(metadataOf("no header"), {});
});

test("money_catalog reads VAULT/7-Pennybacker and skips business and planning files", () => {
  const root = workspace();
  mkdirSync(join(root, ".agents/personas/pennybacker"), { recursive: true });
  writeFileSync(join(root, ".agents/personas/pennybacker/identity.md"), "---\nname: pennybacker\n---\n# Pennybacker\n");
  const money = join(root, "VAULT/7-Pennybacker");
  mkdirSync(join(money, "analysis"), { recursive: true });
  writeFileSync(join(money, "grok-trading-bot.md"), "---\ntype: money-idea\ndescription: Grok bot 3000 to 30000 claim.\ntags: [trading, ai, grok, claim, crypto]\n---\nSeen on X.\n");
  writeFileSync(join(money, "grok-trading-bot-business.md"), "---\ntype: business\n---\n");
  const catalog = moneyCatalog(root);
  assert.deepEqual(catalog.ideas.map((idea) => idea.slug), ["grok-trading-bot"]);
  assert.deepEqual(catalog.ideas[0].outputs, { business: "VAULT/7-Pennybacker/grok-trading-bot-business.md" });
});
