/*
 * ---metadata---
 * type: test
 * @description: spawn-agy-fixes AC1, AC2: every agy run carries session permission grants in --settings (headless agy denies what it would prompt for): workspace read and read-only commands in both modes, workspace write only in agent mode, absolute paths only, no wildcard grant, no find, no bypass flag; the prompt stays last after -p and the mode stays at index 3; no workspace means no file grants.
 * @depends: providers/agy-parse.ts
 * last-updated: 2026-12-21
 * last-model: claude-opus-5-5
 * last-change: create (spawn-agy-fixes 01d)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AGY_READ_COMMANDS, agyArgs, agySettings } from "./providers/agy-parse.ts";

const WS = "/Users/u/Work";
const grants = (args: string[]): string[] => JSON.parse(args[args.indexOf("--settings") + 1]).permissions.allow;

test("AC1: plan mode grants workspace read and read-only commands, never write", () => {
  const allow = grants(agyArgs({ modelId: "gemini/x", mode: "plan", prompt: "p", cwd: WS }));
  assert.ok(allow.includes(`read_file(${WS})`));
  assert.ok(allow.includes("command(grep)") && allow.includes("command(ls)") && allow.includes("command(git log)"));
  assert.ok(!allow.some((g) => g.startsWith("write_file(")));
});

test("AC1: agent mode adds workspace write, still with absolute paths", () => {
  const allow = grants(agyArgs({ modelId: "gemini/x", mode: "agent", prompt: "p", cwd: WS }));
  assert.ok(allow.includes(`write_file(${WS})`) && allow.includes(`read_file(${WS})`));
  assert.deepEqual(allow.filter((g) => g.startsWith("command(")), AGY_READ_COMMANDS.map((c) => `command(${c})`));
});

test("AC1 control: no wildcard grant, no find, no runner, and no file grant without a workspace", () => {
  for (const mode of ["plan", "agent"] as const) {
    const allow: string[] = JSON.parse(agySettings(mode, WS)).permissions.allow;
    for (const g of allow) assert.ok(!/\(\*\)|\(\/\)$|command\((find|node|npm|npx|pnpm|sh|bash)\b/.test(g), g);
    assert.ok(!JSON.parse(agySettings(mode)).permissions.allow.some((g: string) => /^(read|write)_file\(/.test(g)));
  }
});

test("AC2: --settings sits before -p, the prompt stays last, the mode map is unchanged, never the bypass flag", () => {
  for (const [mode, flag] of [["plan", "plan"], ["agent", "accept-edits"]] as const) {
    const args = agyArgs({ modelId: "gemini/gemini-4-neon-high", mode, prompt: "do it", cwd: WS }, "bc17ee89");
    assert.deepEqual(args.slice(-2), ["-p", "do it"]);
    assert.equal(args[3], flag);
    assert.ok(args.indexOf("--settings") < args.indexOf("-p"));
    assert.ok(!args.includes("--dangerously-skip-permissions"));
  }
});
