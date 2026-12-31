/*
 * ---metadata---
 * type: test
 * @description: Lint of the skills, personas, rules and schemas in .agents (BUG-03, BUG-04): a skill has its name and a description, a rule tag names a rule of .agents/rules with its grade, a path inside .agents exists, a rheingold tool is one the server registers, no name of a tool that is gone and no gate left open. The checks run on seeded faults everywhere, on the live files where they are.
 * @layer: test
 * @depends: testkit/catalog.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: rules and schemas too, names of old gates (BUG-04)
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { frontmatterValue, workspaceRootFromModule } from "./testkit/catalog.test.ts";

/** Tools of other servers that were renamed or removed; their servers cannot be asked in a test. */
const GONE: Record<string, string> = {
  show_plans: "show_plans_and_packs",
  get_object_info: "get_scene_info",
  get_viewport_screenshot: "look",
  download_polyhaven_asset: "search_assets and import_asset",
  download_sketchfab_model: "search_assets and import_asset",
  generate_hyper3d_model_via_text: "generate_3d"
};
/** First words of rheingold tool names that no other word in the texts starts with. */
const OURS = /`(?:mcp__rheingold__)?((?:gate|spawn|handoff|experience|comfy|agency|ideas|money)_[a-z_]+)`/g;

interface World {
  /** Rule id -> grade. */
  rules: ReadonlyMap<string, string>;
  /** Tools the rheingold server registers. */
  tools: ReadonlySet<string>;
  /** Whether a path from the workspace root is there. */
  exists: (path: string) => boolean;
}

/** What is wrong in any text of a skill or persona. */
function textFaults(text: string, world: World): string[] {
  const faults: string[] = [];
  for (const [, name] of text.matchAll(/(?<![\w-])(G(?:[3-9]|1[0-6]))(?![\w-])/g)) faults.push(`gate ${name} is gone`);
  if (/\bgate TBD\b/.test(text)) faults.push("gate TBD: name what checks the rule today");
  for (const [name, now] of Object.entries(GONE)) if (new RegExp(`(?<![a-z])${name}(?![a-z_])`).test(text)) faults.push(`${name} is gone, now ${now}`);
  for (const [, name] of text.matchAll(OURS)) if (!world.tools.has(name)) faults.push(`the rheingold server has no tool ${name}`);
  for (const [, id, grade] of text.matchAll(/([A-Z]-[A-Z]{1,2}\d+), (\w+)(?=[\];])/g)) {
    if (!world.rules.has(id)) faults.push(`rule ${id} is in no file of .agents/rules`);
    else if (world.rules.get(id) !== grade) faults.push(`rule ${id} has grade ${world.rules.get(id)}, not ${grade}`);
  }
  for (const [, id] of text.matchAll(/^- ([A-Z]-[A-Z]{1,2}\d+) check: /gm)) if (!world.rules.has(id)) faults.push(`rule ${id} is in no file of .agents/rules`);
  // Of this repository: its logs and what other tools keep in .agents come and go. A pattern names no file.
  for (const [, path] of text.matchAll(/`(\.agents\/(?:architecture|mcp|packages|personas|rules|schemas|skills)\/[^`\s]+)`/g)) if (!/[<*{]/.test(path) && !world.exists(path)) faults.push(`${path} does not exist`);
  return faults;
}

/** What is wrong in a SKILL.md, by its group and folder. */
function skillFaults(text: string, group: string, folder: string, world: World): string[] {
  const faults = textFaults(text, world);
  const name = frontmatterValue(text, "name");
  if (!name) faults.push("no name");
  else if (name !== folder && name !== `${group}-${folder}`) faults.push(`the name ${name} is not that of its folder`);
  if (!frontmatterValue(text, "description")) faults.push("no description");
  const tags = /^Rule tags: .*$/m.exec(text)?.[0];
  if (tags && !tags.includes("from `.agents/rules/")) faults.push("the rule tags do not point to .agents/rules");
  // The ids of the notes, such as [A1, A], before the rules had their own.
  if (tags) for (const [tag] of text.matchAll(/\[[^\]\n]*(?<![\w-])[A-Z]\d+(?=[,;\]])[^\]\n]*\]/g)) faults.push(`${tag} names no rule of .agents/rules`);
  return faults;
}

const rulesOf = (text: string): Array<[string, string]> =>
  [...text.matchAll(/^\| ([A-Z]-[A-Z]{1,2}\d+) \|(.*)$/gm)].map(([, id, rest]) => [id, rest.split(" | ")[2]?.trim() ?? ""]);

const WORLD: World = { rules: new Map(rulesOf("| E-A1 | Read the plan. | A | A | review | x |\n| H-T1 | Name it. | the user 2026-12-19 | house | review | x |")), tools: new Set(["gate_open"]), exists: (path) => path === ".agents/rules/house.md" };
const GOOD = "---\nname: a-b\ndescription: \"d\"\n---\nRule tags: `[id, grade]` from `.agents/rules/house.md`.\n1. Do it with `gate_open`. [E-A1, A; engine] [H-T1, house]\n";

test("BUG-03: a sound skill has no fault", () => {
  assert.deepEqual(skillFaults(GOOD, "a", "b", WORLD), []);
  assert.deepEqual(textFaults("- E-A1 check: gate engine\n`.agents/personas/<id>/identity.md` `.agents/logs/spawn/`", WORLD), []);
});

const SEEDED: Array<[string, string, string, RegExp]> = [
  ["an open gate", "Do it", "gate TBD does it", /^gate TBD/],
  ["a gate that is gone", "Do it", "G9 does it", /^gate G9 is gone/],
  ["a tool that is gone", "Do it", "Call `mcp__krea-ai__show_plans`", /show_plans_and_packs/],
  ["an unknown rheingold tool", "`gate_open`", "`gate_pass`", /no tool gate_pass/],
  ["an unknown rule", "[E-A1, A", "[E-A9, A", /E-A9 is in no file/],
  ["a wrong grade", "[E-A1, A", "[E-A1, B", /E-A1 has grade A, not B/],
  ["an old tag", "[H-T1, house]", "[A1, A]", /\[A1, A\] names no rule/],
  ["an old tag behind another word", "[H-T1, house]", "[the user; T3]", /\[the user; T3\] names no rule/],
  ["rule tags from a note", "`.agents/rules/house.md`", "`docs/notes.md`", /do not point to/],
  ["a path that is not there", "`gate_open`", "`.agents/rules/none.md`", /none\.md does not exist/],
  ["another name", "name: a-b", "name: c", /the name c/],
  ["no name", "name: a-b\n", "", /^no name$/],
  ["no description", "description: \"d\"\n", "", /^no description$/]
];
for (const [what, from, to, fault] of SEEDED) {
  test(`BUG-03 negative: ${what} is found`, () => {
    const bad = GOOD.replace(from, to);
    assert.notEqual(bad, GOOD);
    const faults = skillFaults(bad, "a", "b", WORLD);
    assert.equal(faults.length, 1, faults.join("\n"));
    assert.match(faults[0], fault);
  });
}

const root = workspaceRootFromModule(import.meta.dirname);
const at = (path: string) => join(root, path);
const read = (path: string) => readFileSync(at(path), "utf8");
const files = (dir: string, end: string) => readdirSync(at(dir), { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(end)).map((path) => `${dir}/${path}`);
/** The public copy has neither the rules nor the skills of the personas. */
const absent = !(existsSync(at(".agents/rules/house.md")) && existsSync(at(".agents/skills/root"))) && "live workspace only";

test("BUG-03, BUG-04: the skills, personas, rules and schemas have no fault", { skip: absent }, () => {
  const world: World = {
    rules: new Map(files(".agents/rules", ".md").flatMap((path) => rulesOf(read(path)))),
    tools: new Set(files(".agents/mcp/rheingold/src/features", "tools.ts").flatMap((path) => [...read(path).matchAll(/(?:\.tool|registerTool|\btool)\(\s*"([a-z_]+)"/g)].map(([, name]) => name))),
    exists: (path) => existsSync(at(path))
  };
  assert.ok(world.rules.size > 100 && world.tools.has("spawn_agent") && world.tools.has("gate_open"), `${world.rules.size} rules, ${world.tools.size} tools`);
  const faults = [...files(".agents/skills", ".md"), ...files(".agents/personas", "identity.md"), ...files(".agents/rules", ".md"), ...files(".agents/schemas", ".md")].flatMap((path) => {
    const folder = dirname(path);
    const found = basename(path) === "SKILL.md" ? skillFaults(read(path), basename(dirname(folder)), basename(folder), world) : textFaults(read(path), world);
    return found.map((fault) => `${path}: ${fault}`);
  });
  assert.deepEqual(faults, []);
});
