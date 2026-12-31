/*
 * ---metadata---
 * type: test
 * @description: REL-04 acceptance cases on real files: a Codex patch is judged by the text it leaves (AC1, audit H1), moves, deletions and removed lines included. The reading of patches in detail: kernel/patch-text.test.ts.
 * @depends: hosts/index.ts, infra/index.ts, testkit/hooks/adapters.test.ts, testkit/hooks/session-gate.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: files behind links (REL-04a review 2)
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEditSnapshot, fromCodex, runCodex } from "./hosts/index.ts";
import { createFileAt, createFs, createPaths } from "./infra/index.ts";
import type { Outcome, Payload } from "./kernel/index.ts";
import { evaluate, handle } from "./testkit/hooks/adapters.test.ts";
import { writeState } from "./testkit/hooks/session-gate.test.ts";

const HEAD = "/*\n * ---metadata---\n * type: app-source\n * @description: x\n */\n";
const BODY = "export const a = 1;\nexport const b = 2;\n";
const patchOf = (...lines: string[]) => ["*** Begin Patch", ...lines, "*** End Patch"].join("\n");

function workspace() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "rel04-")));
  mkdirSync(join(root, "src"));
  const deps = { paths: createPaths(root), snapshot: createEditSnapshot(createFs()), fileAt: createFileAt() };
  const file = (path: string, text: string) => writeFileSync(join(root, path), text);
  const payload = (lines: string[], event = "PreToolUse"): Payload => ({ hook_event_name: event, session_id: "s", tool_name: "apply_patch", tool_input: { command: patchOf(...lines) } });
  const parts = (lines: string[], event?: string) => fromCodex(root, payload(lines, event), deps);
  const inputs = (lines: string[], event?: string) => parts(lines, event).payloads.map((p) => p.tool_input);
  const judge = (call: Payload, rules: (p: Payload) => Outcome) => {
    const out = runCodex(root, call, deps, rules);
    return out.kind !== "verdict" ? out.kind : out.verdict.allow ? "allow" : out.verdict.reason;
  };
  const verdict = (lines: string[]) => judge(payload(lines), (p) => ({ kind: "verdict", verdict: evaluate(root, p) }));
  return { root, at: (path: string) => join(root, path), file, payload, parts, inputs, judge, verdict };
}

test("AC1: move a headed file", () => {
  const w = workspace();
  w.file("src/old.ts", HEAD + BODY);
  const move = ["*** Update File: src/old.ts", "*** Move to: src/new.ts", "@@", " export const a = 1;", "-export const b = 2;", "+export const b = 3;"];
  assert.deepEqual(w.parts(move).payloads.map((p) => [p.tool_name, p.tool_input]), [
    ["Write", { file_path: w.at("src/old.ts") }],
    ["Delete", { file_path: w.at("src/old.ts") }],
    ["Write", { file_path: w.at("src/new.ts"), content: `${HEAD}export const a = 1;\nexport const b = 3;\n` }]
  ]);
  assert.equal(w.verdict(move), "allow");
  assert.equal(w.verdict(["*** Delete File: src/old.ts"]), "allow");
});

test("AC1 negative: header removed by update -> cannot be hidden by old text", () => {
  const w = workspace();
  w.file("src/a.ts", HEAD + BODY);
  const header = HEAD.trimEnd().split("\n");
  const strip = (path: string) => [`*** Update File: ${path}`, "@@", ...header.map((line) => `-${line}`), " export const a = 1;"];
  assert.match(w.verdict(strip("src/a.ts")), /Missing metadata header in .*src\/a\.ts/);
  // Also when it only moves, and in the second file of a patch.
  assert.match(w.verdict([strip("src/a.ts")[0], "*** Move to: src/b.ts", ...strip("src/a.ts").slice(1)]), /Missing metadata header in .*src\/b\.ts/);
  assert.match(w.verdict(["*** Add File: src/c.ts", ...header.map((line) => `+${line}`), ...strip("src/a.ts")]), /Missing metadata header in .*src\/a\.ts/);
  // Two sections on one file count together: the first alone passes.
  const first = ["*** Update File: src/a.ts", "@@", `-${header[0]}`];
  assert.equal(w.verdict(first), "allow");
  assert.match(w.verdict([...first, "*** Update File: ./src/a.ts", "@@", ...header.slice(1).map((line) => `-${line}`)]), /Missing metadata header/);
});

test("AC1 negative: a patch whose result is unknown is denied with the reason, never waved through", () => {
  const w = workspace();
  w.file("src/a.ts", HEAD + BODY);
  const cases: Array<[string[], RegExp]> = [
    [["*** Update File: src/a.ts", "@@", "-export const z = 1;", "+export const z = 2;"], /lines to replace are not in .*src\/a\.ts/],
    [["*** Update File: src/none.ts", "@@", "-x", "+y"], /none\.ts does not exist/],
    [["*** Delete File: src/none.ts"], /none\.ts does not exist/],
    [["*** Update File: src/a.ts"], /is empty/],
    [["*** Rename File: src/a.ts"], /belongs to no file/],
    [[], /names no file/]
  ];
  for (const [patch, why] of cases) assert.match(w.verdict(patch), why, patch.join("|"));
  // The rules still see the path, and a denial of their own comes first.
  const locked = (p: Payload): Outcome => ({ kind: "verdict", verdict: { allow: false, reason: `locked ${String(p.tool_input?.file_path)}` } });
  assert.equal(w.judge(w.payload(cases[0][0]), locked), `locked ${w.at("src/a.ts")}`);
});

test("AC1 negative: a deletion or a move away is checked as one (review 1 F1)", () => {
  const w = workspace();
  const month = "VAULT/3-Agency/Instagram/Brand/3-Content/2026-12";
  const content = `${month}/2026-12-content.md`;
  mkdirSync(w.at(month), { recursive: true });
  w.file(content, "---\ntype: content\n---\n# December\n\n## Post 01 (2026-12-03) . stage: copy\n### Copy\nText.\n");
  mkdirSync(w.at(".agents"));
  w.file(".agents/spawn-routes.md", "---\ntype: x\n---\n| GPT | codex |\n");
  const session_id = `rel04-${process.pid}`;
  writeState(session_id, { persona: "engineer", begun: { provider: "gpt", model: "m" } });
  const all = (lines: string[]) => w.judge({ ...w.payload(lines), session_id }, (p) => handle(w.root, p));
  assert.match(all([`*** Delete File: ${content}`]), /Content band/);
  assert.match(all([`*** Update File: ${content}`, "*** Move to: src/notes.md", "@@", " Text."]), /Content band/);
  assert.match(all(["*** Delete File: .agents/spawn-routes.md"]), /route/i);
});

test("AC1 negative: only one patch text is judged, wherever it stands (review 1 F3, F4)", () => {
  const w = workspace();
  w.file("src/a.ts", HEAD + BODY);
  const text = (path: string) => patchOf(`*** Delete File: ${path}`);
  const call = (tool_input: Record<string, unknown>) => w.judge({ ...w.payload([]), tool_input }, (p) => ({ kind: "verdict", verdict: evaluate(w.root, p) }));
  assert.match(call({ description: text("src/a.ts"), command: text("src/b.ts") }), /two different patch texts/);
  assert.equal(call({ patch: text("src/a.ts"), command: text("src/a.ts") }), "allow", "the same text twice");
  assert.equal(call({ command: ["apply_patch", text("src/a.ts")] }), "allow");
  let deep: unknown = "x";
  for (let i = 0; i < 20_000; i++) deep = [deep];
  assert.match(call({ junk: deep, command: text("src/none.ts") }), /none\.ts does not exist/);
  assert.match(call({ command: "ls" }), /no patch text/);
});

test("AC1 negative: a link hides neither the file behind it nor a protected folder (review 2 F7, F8)", () => {
  const w = workspace();
  const header = HEAD.trimEnd().split("\n").map((line) => `-${line}`);
  w.file("src/a.ts", HEAD + BODY);
  symlinkSync(w.at("src/a.ts"), w.at("src/link.ts"));
  assert.match(w.verdict(["*** Update File: src/a.ts", "@@", ...header, "*** Delete File: src/link.ts"]), /link\.ts is a link/);
  assert.match(w.verdict(["*** Update File: src/link.ts", "*** Move to: src/b.ts", "@@", ` ${BODY.split("\n")[0]}`]), /link\.ts is a link/);
  assert.match(w.verdict(["*** Update File: src/link.ts", "@@", ...header]), /Missing metadata header/, "an update goes through the link");
  mkdirSync(w.at("VAULT/1-Profile"), { recursive: true });
  w.file("VAULT/1-Profile/CV.md", "---\ntype: x\n---\n");
  symlinkSync(w.at("VAULT/1-Profile"), w.at("shortcut"));
  const session_id = `rel04-link-${process.pid}`;
  writeState(session_id, { persona: "engineer", begun: { provider: "gpt", model: "m" } });
  const all = (lines: string[]) => w.judge({ ...w.payload(lines), session_id }, (p) => handle(w.root, p));
  for (const patch of [["*** Delete File: shortcut/CV.md"], ["*** Add File: shortcut/new.md", "+---", "+type: x", "+---"]]) assert.match(all(patch), /profile unlock/, patch[0]);
});

test("AC1: links and letter case lead to one name, also for a new file (review 1 F2)", () => {
  const w = workspace();
  symlinkSync(w.at("src"), w.at("link"));
  const real = w.at("src/New.ts");
  assert.deepEqual(createFileAt("linux")(w.at("link/New.ts")), { real, id: real, link: false });
  assert.equal(createFileAt("darwin")(w.at("link/New.ts")).id, real.toLowerCase());
  assert.equal(createFileAt()(w.at("link")).link, true);
  w.file("src/a.ts", HEAD + BODY);
  const twice = (second: string) => w.verdict(["*** Update File: src/a.ts", "@@", "-export const b = 2;", "+export const b = 3;", `*** Update File: ${second}`, "@@", "-export const b = 3;"]);
  assert.equal(twice("link/a.ts"), "allow");
  if (existsSync(w.at("SRC/A.TS"))) assert.equal(twice("SRC/A.ts"), "allow");
});

test("AC1: after the tool the files are named without a content, whatever the patch does to them now", () => {
  const w = workspace();
  w.file("src/new.ts", HEAD + BODY);
  const patch = ["*** Update File: src/old.ts", "*** Move to: src/new.ts", "@@", "-export const b = 0;", "+export const b = 2;"];
  assert.equal(w.parts(patch, "PostToolUse").problem, undefined);
  assert.deepEqual(w.inputs(patch, "PostToolUse"), [{ file_path: w.at("src/old.ts") }, { file_path: w.at("src/new.ts") }]);
});
