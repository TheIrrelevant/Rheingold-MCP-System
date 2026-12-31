/*
 * ---metadata---
 * type: test
 * @description: GFU-11: the process guard and the spawn guard refuse what a line hands to a shell as they refuse it when it is typed (AC1), and leave a text that only names it alone (AC2); a long line is judged in time (AC3). Text only, nothing is run.
 * @layer: test
 * @depends: features/process-guard/rules.ts, features/spawn/index.ts, kernel/index.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GFU-11)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { processGuardRule } from "./features/process-guard/rules.ts";
import { spawnGuardRule } from "./features/spawn/rules.ts";
import { innerCommands, type Clock, type HookRule, type ShellEvent } from "./kernel/index.ts";

const clock = { now: () => new Date(0) } as unknown as Clock;
const spawns = (child: boolean) => spawnGuardRule({ session: { read: () => ({}), patch: () => {} }, child, routes: () => undefined, switchLog: () => {} } as unknown as Parameters<typeof spawnGuardRule>[0], clock);
const RULES: Array<[HookRule, string, RegExp]> = [
  [processGuardRule(), "pkill x", /^Blocked: pkill/],
  [processGuardRule(), "git commit --no-verify -m x", /^Git hooks: /],
  [spawns(false), "claude auth login", /^Credentials: /],
  [spawns(false), "claude " + "-p x", /^Spawn route: /],
  [spawns(true), "git push", /^Child: git push/]
];
const say = (rule: HookRule, command: string) => {
  const verdict = rule.onShell?.({ command, session: "s", cwd: "/w" } as unknown as ShellEvent) ?? { allow: true };
  return verdict.allow ? "allowed" : verdict.reason ?? "";
};

test("AC1: what a line hands to a shell is refused as when it is typed", () => {
  assert.deepEqual(innerCommands("echo 'pkill x' | sh").includes("pkill x"), true);
  for (const form of ["C", "sh -c 'C'", "eval 'C'", "nice C", "timeout 5 C", "echo 'C' | sh", "bash <(echo 'C')", "sh <<'E'\nC\nE", "sh <<< 'C'", "X='C'; echo \"$X\" | sh", "echo \"sh -c 'C'\" | bash", "if true; then C; fi", "find . -maxdepth 0 -exec sh -c 'C' ';'", "find . -execdir C {} +", "trap 'C' EXIT"])
    for (const [rule, command, refusal] of RULES) assert.match(say(rule, form.replace("C", () => command)), refusal, `${form} ${command}`);
});

test("AC1: a kill fed by pgrep is seen in code too (review 2)", () => {
  for (const line of ["eval 'kill $(pgrep node)'", "bash -lc 'pgrep node | xargs kill'", "X='pgrep node | xargs kill'; eval $X"]) assert.match(say(RULES[0][0], line), /^Blocked: kill fed by pgrep/, line);
});

test("AC2: a text that only names it passes", () => {
  for (const form of ["echo 'C'", "echo 'C' > note.txt", "git log --grep 'C'", "grep -n 'C' f | head", "sh -c \"echo 'C'\"", "python3 - <<'E'\nprint('C')\nE"])
    for (const [rule, command] of RULES) assert.equal(say(rule, form.replace("C", () => command)), "allowed", `${form} ${command}`);
  for (const command of ["kill 4242", "echo 'git status' | sh", "git push --dry-run", "claude auth status"]) for (const [rule] of RULES) assert.equal(say(rule, command), "allowed", command);
});

test("AC3: a long line is judged in time", () => {
  for (const line of ["echo 'ls' | sh; ".repeat(3000), `${"sh -c 'ls'; ".repeat(3000)}`, `${"sh <(".repeat(1000)}echo x${")".repeat(1000)}`]) for (const [rule, command, refusal] of RULES) {
    const start = performance.now();
    assert.match(say(rule, `${command}; ${line}`), refusal);
    say(rule, line);
    assert.ok(performance.now() - start < 8000, line.slice(0, 40));
  }
});
