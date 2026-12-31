/*
 * ---metadata---
 * type: test
 * @description: FSR-01 (step file docs/active/rheingold/fs-strict-reads/fs-strict-reads-01.md), AC1 to AC4 with folders really locked: a listing tells a missing folder from an unreadable one, an approval stays closed while a folder that could hold the post cannot be read, and the vault index is not written over what nobody could look at.
 * @layer: test
 * @depends: testkit/config.test.ts, testkit/hooks/adapters.test.ts, testkit/hooks/session-gate.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (FSR-01)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createConfig } from "./infra/config.ts";
import { memoryFs } from "./infra/fakes.ts";
import { createCalendarBridge, createClock, createFs, createHasher, createLog, createPaths } from "./infra/index.ts";
import { hookEngine, hookInfra } from "./plugins.ts";
import { fixtureRoot } from "./testkit/config.test.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { readState, writeState } from "./testkit/hooks/session-gate.test.ts";

/** Runs `work` while the folder has the mode, and gives the right back whatever happens. */
function locked<T>(folder: string, work: () => T, mode = 0o000): T {
  chmodSync(folder, mode);
  try {
    return work();
  } finally {
    chmodSync(folder, 0o755);
  }
}

const put = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

test("AC1: a listing tells a missing folder from an unreadable one", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsr01-"));
  put(join(dir, "a.md"), "");
  put(join(dir, "sub/b.md"), "");
  const fs = createFs();
  assert.deepEqual(fs.listStrict(dir)?.sort(), ["a.md", "sub"]);
  assert.deepEqual(fs.listStrict(join(dir, "nowhere")), []);
  assert.equal(fs.listStrict(join(dir, "a.md")), undefined, "a file is no folder");
  locked(dir, () => {
    assert.equal(fs.listStrict(dir), undefined);
    assert.equal(fs.listStrict(join(dir, "sub")), undefined, "nobody can tell whether it is there");
    assert.deepEqual([fs.list(dir), fs.listDeep(dir)], [[], []], "the others answer as before");
  });
  const fake = memoryFs({ "/w/a.md": "" });
  assert.deepEqual([fake.listStrict("/w"), fake.listStrict("/nowhere"), fake.listStrict("/w/a.md")], [["a.md"], [], undefined], "the fake keeps the contract");
});

const post = (stage: string) => `---\ntype: content\n---\n# December\n\n## Post 03 (2026-12-09, Wed 12:00, single) . stage: ${stage}\n\n### Copy\n\nThe caption.\n`;

/** An agency folder; `say` gives what the hook answers to a prompt and the places it opened. */
function agency(posts: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "fsr01-"));
  const at = (name: string) => join(root, "VAULT/3-Agency", name);
  for (const [brand, stage] of Object.entries(posts)) put(at(`${brand}/3-Content/2026-12/2026-12-content.md`), post(stage));
  const session_id = `fsr01-${randomUUID()}`;
  writeState(session_id, { persona: "elizabeth", begun: { provider: "p", model: "m" } });
  const say = (prompt: string) => {
    const out = handle(root, { hook_event_name: "UserPromptSubmit", session_id, prompt });
    return { text: out.kind === "context" ? out.text ?? "" : "", open: (readState(session_id).approvedTexts ?? []).map(({ place }) => place) };
  };
  return { at, say };
}
const [L, I] = ["LinkedIn/ExampleBrand", "Instagram/Kraftreich"];
const OPEN = [`${L} 2026-12`];

test("AC2: an unreadable folder that could hold the post keeps it closed", () => {
  const a = agency({ [L]: "master", [I]: "copy" });
  assert.deepEqual(a.say("approve P03").open, OPEN);
  const cases: Array<[string, number, RegExp]> = [
    [`${I}/3-Content/2026-12`, 0o000, /post 3 is not open: Instagram\/Kraftreich 2026-12 cannot be read\./],
    [`${I}/3-Content`, 0o000, /not open: Instagram\/Kraftreich cannot be read\./],
    [I, 0o000, /not open: Instagram\/Kraftreich cannot be read\./],
    ["Instagram", 0o000, /not open: Instagram cannot be read\./],
    ["Instagram", 0o600, /not open: Instagram cannot be read\./],
    ["", 0o000, /not open: the agency folder cannot be read\./]
  ];
  for (const [folder, mode, says] of cases) {
    const { text, open } = locked(a.at(folder), () => a.say("approve P03"), mode);
    assert.match(text, says);
    assert.deepEqual(open, [], `${folder} ${mode.toString(8)}`);
  }
  assert.deepEqual(a.say("approve P03").open, OPEN, "readable again");
  mkdirSync(a.at(`${I}/3-Content/2026-12/assets`));
  assert.deepEqual(locked(a.at(`${I}/3-Content/2026-12/assets`), () => a.say("approve P03")).open, OPEN, "no content file can lie there");
  symlinkSync(a.at("gone"), a.at("Instagram/Old"));
  const link = a.say("approve P03");
  assert.match(link.text, /not open: Instagram cannot be read\./, "a link that points nowhere (Q2)");
  assert.deepEqual(link.open, []);
});

test("AC3: names leave out only a folder they rule out", () => {
  const a = agency({ [L]: "master", [I]: "master", "LinkedIn/Second": "copy" });
  const month = `${L}/3-Content/2026-12`;
  const during = (folder: string, prompt: string) => locked(a.at(folder), () => a.say(prompt));
  for (const prompt of ["approve LinkedIn P03", "approve LinkedIn ExampleBrand 2026-12 P03"]) assert.deepEqual(during("Instagram", prompt).open, OPEN, prompt);
  assert.deepEqual(during("LinkedIn/Second", "approve ExampleBrand P03").open, OPEN, "the brand is known and another one");
  assert.deepEqual(during("LinkedIn/Second/3-Content/2026-12", "approve LinkedIn 2026-11 P03").open, []);

  const second = during("LinkedIn/Second/3-Content", "approve LinkedIn 2026-12 P03");
  assert.match(second.text, /not open: LinkedIn\/Second cannot be read\./, "its months are not known");
  const own = during(month, "approve LinkedIn 2026-12 P03");
  assert.match(own.text, /not open: LinkedIn\/ExampleBrand 2026-12 cannot be read\./);
  const brand = during("Instagram", "approve ExampleBrand P03");
  assert.match(brand.text, /not open: Instagram cannot be read\./, "its brands are not known");
  for (const { open } of [second, own, brand]) assert.deepEqual(open, []);
  const other = during(month, "approve LinkedIn 2026-11 P03");
  assert.match(other.text, /none stands at master in linkedin 2026-11/, "the month is known and another one");
});

test("AC3 negative: a date in the name of a brand is not the month of its folder (review 1 CR-1)", () => {
  for (const name of ["Summit 2026-11", "2026-11"]) {
    const a = agency({ [L]: "master", [`LinkedIn/${name}`]: "master" });
    for (const folder of [`LinkedIn/${name}`, `LinkedIn/${name}/3-Content`]) {
      for (const [prompt, mode] of [["approve 2026-12 P03", 0o000], ["approve LinkedIn 2026-12 P03", 0o600]] as const) {
        const { text, open } = locked(a.at(folder), () => a.say(prompt), mode);
        assert.ok(text.includes(`not open: LinkedIn/${name} cannot be read.`), text);
        assert.deepEqual(open, [], `${folder}, ${prompt}`);
      }
    }
    assert.deepEqual(locked(a.at(`LinkedIn/${name}`), () => a.say("approve ExampleBrand P03")).open, OPEN, "another brand by name");
    const month = locked(a.at(`LinkedIn/${name}/3-Content/2026-12`), () => a.say("approve LinkedIn 2026-12 P03"));
    assert.deepEqual(month.open, [], "its month is known and the same");
  }
});

test("AC4: an unreadable folder leaves the index as it is", () => {
  const root = mkdtempSync(join(tmpdir(), "fsr01-"));
  const at = (name: string) => join(root, "VAULT", name);
  put(at("2-Ideas/a.md"), "---\ndescription: One.\n---\n");
  put(at("7-Pennybacker/b.md"), "---\ndescription: Two.\n---\n");
  mkdirSync(at("2-Ideas/analysis"));
  const ctx = { config: createConfig(fixtureRoot()), paths: createPaths(root), clock: createClock(), hash: createHasher(), log: createLog(() => {}) };
  const run = hookEngine(ctx, hookInfra(ctx, { fs: createFs(), calendar: createCalendarBridge(), load: (file) => import(file) }), ["vault"]);
  /** What the rule engine reports of a failed rule comes back on the outcome and is shown to the user (GAT-01b). */
  const shell = () => run({ hook_event_name: "PostToolUse", session_id: "fsr01", cwd: root, tool_name: "Bash", tool_input: { command: "touch VAULT/x" } }).failed?.map(({ source, message }) => `${source}: ${message}`) ?? [];
  assert.deepEqual(shell(), []);
  const before = readFileSync(at("2-Ideas/INDEX.md"), "utf8");
  assert.match(before, /\*\*analysis\/\*\* \(empty\)/, "really empty");

  put(at("2-Ideas/c.md"), "---\ndescription: Three.\n---\n");
  put(at("7-Pennybacker/d.md"), "---\ndescription: Four.\n---\n");
  const said = locked(at("2-Ideas/analysis"), shell);
  assert.equal(readFileSync(at("2-Ideas/INDEX.md"), "utf8"), before);
  assert.match(readFileSync(at("7-Pennybacker/INDEX.md"), "utf8"), /d\.md/, "the others get theirs");
  assert.equal(said.length, 1);
  assert.match(said[0], /^rule vault: .*Cannot list .*2-Ideas\/analysis/);

  assert.deepEqual(shell(), []);
  assert.match(readFileSync(at("2-Ideas/INDEX.md"), "utf8"), /c\.md/, "readable again");
});
