/*
 * ---metadata---
 * type: test
 * @description: Cases of the apply_patch reader (REL-04 AC1), taken from the behaviour of codex-rs/apply-patch 0.179.0: where a chunk lands, line endings, later sections on earlier results, what is refused.
 * @depends: kernel/patch-text.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the cost case measures processor time
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePatch, patchedFiles } from "./patch-text.ts";

const patch = (...lines: string[]) => ["*** Begin Patch", ...lines, "*** End Patch"].join("\n");
const apply = (text: string, disk: Record<string, string> = {}) => Object.fromEntries(patchedFiles(parsePatch(text), (path) => path.replace(/^\.\//, ""), (path) => disk[path.toLowerCase()], (path) => ({ real: path, id: path.toLowerCase(), link: false })).map(({ path, text }) => [path, text]));
const update = (before: string, ...lines: string[]) => apply(patch("*** Update File: f", ...lines), { f: before }).f;

test("AC1: a chunk lands where Codex puts it", () => {
  const cases: Array<[string, string[], string]> = [
    ["a\nb\nc\n", ["@@", " a", "-b", "+B", " c"], "a\nB\nc\n"],
    ["x\nfn one\n  v\nfn two\n  v\n", ["@@ fn two", "-  v", "+  w"], "x\nfn one\n  v\nfn two\n  w\n"],
    ["v\nm\nv\n", ["@@", "-v", "+w", "*** End of File"], "v\nm\nw\n"],
    ["a\nb\n", ["@@", "+c"], "a\nb\nc\n"],
    ["a\nb\n", ["-a", "@@", "-b", "+c"], "c\n"],
    ["a\nb\na\n", ["@@", "-a", "+1", "@@", "-a", "+2"], "1\nb\n2\n"],
    ["a  \n\tb\n", ["@@", " a", "-b", "+c"], "a  \nc\n"],
    ["say \u201chi\u201d \u2014 now\nb\n", ["@@", ' say "hi" - now', "-b", "+c"], "say \u201chi\u201d \u2014 now\nc\n"],
    ["a\nb", ["@@", " a", "-b", "+c", ""], "a\nc\n"],
    ["a\n\nb\n", ["@@", " a", "", "-b", "+c"], "a\n\nc\n"],
    ["a\r\nb\r\n", ["@@", " a", "-b", "+c"], "a\r\nc\r\n"],
    ["a\nb", ["@@", "-a", "+c"], "c\nb\n"],
    ["", ["@@", "+a"], "a\n"],
    ["*** Add File: x\nb\n", ["@@", " *** Add File: x", "-b"], "*** Add File: x\n"]
  ];
  for (const [before, lines, after] of cases) assert.equal(update(before, ...lines), after, JSON.stringify(lines));
});

test("AC1: sections follow each other", () => {
  const disk = { a: "1\n", b: "2\n" };
  assert.deepEqual(apply(patch("*** Update File: a", "*** Move to: c", "@@", "-1", "+one", "*** Update File: ./c", "@@", " one", "+more", "*** Delete File: b", "*** Add File: b", "+new"), disk), { c: "one\nmore\n", a: undefined, b: "new\n" });
  assert.deepEqual(apply(patch("*** Add File: a", "*** Update File: b", "*** Move to: b", "@@", " 2"), disk), { a: "", b: undefined }, "an empty file; a move onto itself removes the file, as Codex does");
  assert.deepEqual(apply(`<<'EOF'\n${patch("*** Environment ID: x", "*** Delete File: a").replaceAll("\n", "\r\n")}\r\nEOF`, disk), { a: undefined });
});

test("AC1: two spellings of one file are one file; each is reported with the last text (review 1 F2)", () => {
  const disk = { a: "x\n" };
  assert.deepEqual(apply(patch("*** Update File: a", "@@", "-x", "+y", "*** Update File: A", "@@", "-y", "+z"), disk), { a: "z\n", A: "z\n" });
  assert.deepEqual(apply(patch("*** Update File: a", "*** Move to: A", "@@", "-x", "+y"), disk), { a: undefined, A: undefined }, "Codex writes the target, then removes the source: the same file");
});

test("AC1 negative: repeating lines cost one pass (review 1 F5)", { timeout: 120_000 }, () => {
  // Processor time: other work on the machine does not count.
  const spent = () => {
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  };
  const start = process.cpuUsage();
  assert.throws(() => apply(patch("*** Update File: f", "@@", ...Array(10_000).fill("-a"), "-b"), { f: "a\n".repeat(100_000) }), /not in f/);
  assert.ok(spent() < 5000, `one that starts over at every line takes far longer: ${spent()} ms`);
  // Each chunk is found only by the third reading, so the first two run to the end of the file every time.
  const many = Array.from({ length: 5_000 }, () => ["@@", "-a", "+b"]).flat();
  assert.throws(() => apply(patch("*** Update File: f", ...many), { f: " a\n".repeat(100_000) }), /too large to check/);
  // The limit counts for the whole patch, not for each section (review 2 F9).
  const sections = Array.from({ length: 5_000 }, () => ["*** Update File: f", "@@", "+x"]).flat();
  assert.throws(() => apply(patch(...sections), { f: "a\n".repeat(100_000) }), /too large to check/);
  assert.ok(spent() < 15_000, `${spent()} ms`);
  assert.equal(apply(patch(...sections.slice(0, 600)), { f: "a\n".repeat(1_000) }).f?.length, 2_400, "200 sections on a usual file");
});

test("AC1 negative: what Codex refuses is refused", () => {
  const cases: Array<[string, RegExp]> = [
    [patch("*** Delete File: a", "*** Update File: a", "@@", "-1"), /a does not exist/],
    [patch("*** Update File: a", "@@", "-1", "@@", "-1"), /not in a/],
    [patch("*** Update File: a", "@@ none", "-1"), /no line "none"/],
    [patch("*** Update File: a", "@@", "1"), /starts with none of/],
    [patch("*** Update File: a", "@@", "-1", "*** End of File", "+2"), /has to follow/],
    [patch("*** Update File: a", "*** Move to: b"), /is empty/],
    [patch("*** Add File: b", "x"), /belongs to no file/],
    [patch("*** Delete File: a", "+x"), /belongs to no file/],
    ["*** Begin Patch\n*** Delete File: a", /no Begin Patch and End Patch/]
  ];
  for (const [text, why] of cases) assert.throws(() => apply(text, { a: "1\n" }), why, text);
});
