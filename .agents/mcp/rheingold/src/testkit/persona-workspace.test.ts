/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): a temporary workspace with three personas and the files session_begin reads (REL-02).
 * @layer: test
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-02a review 2, split of rel-02.test.ts)
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function personaWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "rel-02-"));
  for (const [id, card] of [["engineer", "engineer, Developer: builds."], ["karl", "karl, Brand Manager: approves."], ["elizabeth", "elizabeth (Lizzy), Creative Director: leads."]]) {
    mkdirSync(join(root, ".agents/personas", id), { recursive: true });
    writeFileSync(join(root, ".agents/personas", id, "identity.md"), `---\nname: ${id}\ndescription: ${card}\ndisplay_name: ${id[0].toUpperCase()}${id.slice(1)}\n---\n`);
  }
  for (const dir of [".agents/skills", ".cursor", "Tools"]) mkdirSync(join(root, dir));
  writeFileSync(join(root, ".cursor/mcp.json"), JSON.stringify({ mcpServers: {} }));
  for (const file of ["MEMORY.md", "USER-PREFERENCES.md", "masterplan.md"]) writeFileSync(join(root, file), "# x\n");
  return root;
}
