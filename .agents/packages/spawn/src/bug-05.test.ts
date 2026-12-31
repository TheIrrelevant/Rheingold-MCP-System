/*
 * ---metadata---
 * type: test
 * @description: BUG-05: a Claude child that reaches the time limit keeps its session id, so it can be resumed, and a report it prints while it is being stopped is kept. Real processes with a fake CLI; no provider is called.
 * @layer: test
 * @depends: providers/claude.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (BUG-05)
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "bug-05-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** Answers with the arguments it got; "hang" never answers, "late" answers when it is told to end. */
const file = join(dir, "claude");
writeFileSync(file, `#!${process.execPath}
const args = process.argv.slice(2);
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const print = () => process.stdout.write(JSON.stringify({ result: JSON.stringify({ given: after("--session-id"), resumed: after("--resume") }), is_error: false, session_id: after("--session-id") ?? after("--resume") }));
const task = args.at(-1);
if (task === "answer") print();
else {
  if (task === "late") process.on("SIGTERM", () => { print(); setTimeout(() => process.exit(0), 50); });
  setInterval(() => {}, 1000);
}
`, { mode: 0o755 });
Object.assign(process.env, { RHEINGOLD_CLAUDE: file, RHEINGOLD_CLAUDE_TIMEOUT_MS: "1500" });
const { claudeProvider } = await import("./providers/claude.ts");
const request = (prompt: string) => ({ prompt, modelId: "claude/opus", mode: "plan" as const, cwd: dir, name: "rheingold-critic" });
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

test("BUG-05: a child stopped at the limit has an id and is resumed under it", async () => {
  const out = await claudeProvider.spawn(request("hang"));
  assert.deepEqual([out.status, out.failure?.reason], ["error", "timeout"]);
  assert.match(out.agentId, UUID);
  assert.ok(out.runId.startsWith(`${out.agentId}@`));
  const next = await claudeProvider.resume(out.agentId, "answer", dir, "claude/opus", "plan");
  assert.deepEqual([next.status, next.agentId, JSON.parse(next.result ?? "{}")], ["finished", out.agentId, { resumed: out.agentId }]);
});

test("BUG-05: a report printed while the child is stopped is kept, the run stays a timeout", async () => {
  const out = await claudeProvider.spawn(request("late"));
  assert.deepEqual([out.status, out.failure?.reason], ["error", "timeout"]);
  assert.deepEqual(JSON.parse(out.result ?? "{}"), { given: out.agentId });
});

test("BUG-05: two children get two ids; a finished run names its own", async () => {
  const [a, b] = await Promise.all([claudeProvider.spawn(request("answer")), claudeProvider.spawn(request("answer"))]);
  assert.notEqual(a.agentId, b.agentId);
  assert.deepEqual([a.status, JSON.parse(a.result ?? "{}")], ["finished", { given: a.agentId }]);
});

test("BUG-05 negative: a run that never started has no child to resume", async () => {
  rmSync(file);
  const out = await claudeProvider.spawn(request("answer"));
  assert.deepEqual([out.status, out.agentId], ["error", "unknown"]);
  assert.notEqual(out.failure?.reason, "timeout");
});
