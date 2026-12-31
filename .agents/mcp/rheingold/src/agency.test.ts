/*
 * ---metadata---
 * type: test
 * @description: Checks the brand catalog: agency_brands lists VAULT/3-Agency/<Platform>/<Brand>, agency_open returns the files and flags a missing guideline.
 * last-updated: 2026-11-29
 * last-model: claude-opus-5-5
 * last-change: mode tests removed with the modes hook
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listBrands, openBrand } from "./testkit/agency.test.ts";

/** A temporary workspace with Lizzy's identity and two brands. */
function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), "agency-"));
  // The workspace layout and texts come from the workspace config (pilot S5b).
  writeFileSync(join(root, "rheingold.config.json"), JSON.stringify({
    agency: "VAULT/3-Agency",
    brand: { guideline: "1-Brand Guideline", strategy: "2-Strategy", content: "3-Content", reports: "4-Reports", archive: "5-Archive" },
    contentFile: "<YYYY-MM>/<YYYY-MM>-content.md",
    userName: "the user",
    defaultGuideline: { brand: "Kraftreich", path: "VAULT/3-Agency/Instagram/Kraftreich/1-Brand Guideline/BRAND-GUIDELINE.md" }
  }));
  mkdirSync(join(root, ".agents/personas/elizabeth"), { recursive: true });
  writeFileSync(join(root, ".agents/personas/elizabeth/identity.md"), "---\nname: elizabeth\n---\n# Elizabeth\n");
  const li = join(root, "VAULT/3-Agency/LinkedIn/ExampleBrand");
  for (const section of ["1-Brand Guideline", "2-Strategy", "3-Content/2026-11", "4-Reports", "5-Archive"]) {
    mkdirSync(join(li, section), { recursive: true });
  }
  writeFileSync(join(li, "2-Strategy/todo.md"), "---\ndescription: Open tasks.\n---\n");
  writeFileSync(join(li, "3-Content/2026-11/2026-11-content.md"), "---\ndescription: November posts.\n---\n");
  const ig = join(root, "VAULT/3-Agency/Instagram/Kraftreich/1-Brand Guideline");
  mkdirSync(ig, { recursive: true });
  writeFileSync(join(ig, "BRAND-GUIDELINE.md"), "---\ndescription: Kraftreich guideline.\n---\n");
  return root;
}


test("brands come from VAULT/3-Agency/<Platform>/<Brand>; agency_open returns files and flags a missing guideline", () => {
  const root = workspace();
  assert.deepEqual(listBrands(root), ["Instagram/Kraftreich", "LinkedIn/ExampleBrand"]);
  const li = openBrand(root, "linkedin/examplebrand");
  assert.equal(li.brand, "LinkedIn/ExampleBrand");
  assert.ok(li.guidelineMissing);
  assert.deepEqual(li.strategy, [{ path: "VAULT/3-Agency/LinkedIn/ExampleBrand/2-Strategy/todo.md", description: "Open tasks." }]);
  assert.deepEqual(li.contentMonths, ["2026-11"]);
  assert.equal(li.latestContent[0].description, "November posts.");
  const ig = openBrand(root, "Instagram/Kraftreich");
  assert.equal(ig.guidelineMissing, undefined);
  assert.equal(ig.guideline[0].description, "Kraftreich guideline.");
  assert.throws(() => openBrand(root, "TikTok/Nobody"), /Unknown brand/);
});
