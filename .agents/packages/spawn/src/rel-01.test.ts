/*
 * ---metadata---
 * type: test
 * @description: REL-01: a child run settles once within its deadline plus a bounded grace (ignored SIGTERM, held pipes, failed start), and a recovered stream error in Codex ends as one finished result while a terminal failure stays. Real processes with fake CLIs; no provider is called.
 * @layer: test
 * @depends: providers/cli-run.ts, providers/codex.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";
import { runCli } from "./providers/cli-run.ts";

const TIMEOUT = 2500;
const GRACE = 400;
const SLACK = 1500;
const dir = mkdtempSync(join(tmpdir(), "rel-01-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A fake CLI: prints the records of the case its prompt names; "late" cases print them only when told to end. */
function fakeCli(name: string, cases: Record<string, unknown[]>): string {
  const file = join(dir, name);
  writeFileSync(file, `#!${process.execPath}
const cases = ${JSON.stringify(cases)};
const key = Object.keys(cases).find((k) => process.argv.at(-1).endsWith(k));
const print = () => process.stdout.write(cases[key].map((r) => JSON.stringify(r) + "\\n").join(""));
if (key.startsWith("late")) {
  process.on("SIGTERM", () => { print(); setTimeout(() => process.exit(0), 50); });
  setInterval(() => {}, 1000);
} else print();
`, { mode: 0o755 });
  return file;
}

const codexDone = [{ type: "item.completed", item: { type: "agent_message", text: "DONE" } }, { type: "turn.completed", usage: { input_tokens: 3, output_tokens: 2 } }];

// The providers read their binary and deadline from the env when they load.
Object.assign(process.env, {
  RHEINGOLD_NODE: process.execPath,
  RHEINGOLD_CODEX_TIMEOUT_MS: String(TIMEOUT),
  OPENROUTER_API_KEY: "test",
  RHEINGOLD_CODEX: fakeCli("codex", {
    recovered: [{ type: "error", message: "Reconnecting... 1/5" }, ...codexDone],
    terminal: [{ type: "turn.failed", error: { message: "usage limit reached" } }, { type: "error", message: "stale" }, ...codexDone],
    cut: [{ type: "error", message: "stream disconnected" }],
    wordless: [{ type: "turn.failed", error: { message: "" } }, ...codexDone],
    "late-output": codexDone
  })
});
const { codexProvider } = await import("./providers/codex.ts");
const providers = [codexProvider];
const request = (prompt: string) => ({ prompt, modelId: "codex/x", mode: "plan" as const, cwd: dir, name: "rheingold-engineer" });

/** A child that starts a second process holding its stdout, then prints that process's pid. */
const holding = (then: string) => {
  const holder = 'process.stdout.on("error", () => {}); setInterval(() => process.stdout.write("late\\n"), 40);';
  return `const c = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(holder)}], { stdio: ["ignore", "inherit", "ignore"], detached: true }); console.log(c.pid); c.unref(); ${then}`;
};
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const node = (script: string, onLine: (line: string) => void, timeout = TIMEOUT) =>
  runCli(process.execPath, ["-e", script], dir, timeout, onLine, process.env, GRACE);

test("AC1: stalled owned child -> timeout with cleanup result after bounded grace", async () => {
  let pid = 0;
  const run = await node('process.on("SIGTERM", () => {}); console.log(process.pid); setInterval(() => {}, 1000);', (line) => { pid = Number(line); });
  assert.match(run.killed ?? "", /^timeout after 2500 ms; .*SIGKILL/);
  assert.equal(run.cleanup, "forced");
  assert.ok(run.durationMs >= TIMEOUT + GRACE && run.durationMs < TIMEOUT + 2 * GRACE + SLACK, `${run.durationMs} ms`);
  assert.ok(pid > 0 && !alive(pid));
});

test("AC1: held pipes after a normal exit -> the result comes after one grace, no late line, the other process lives", async () => {
  const lines: string[] = [];
  const run = await node(holding(""), (line) => lines.push(line), 20_000);
  const pid = Number(lines[0]);
  try {
    assert.equal(run.killed, undefined);
    assert.equal(run.code, 0);
    assert.equal(run.cleanup, "pipes-held");
    assert.ok(run.durationMs < GRACE + SLACK, `${run.durationMs} ms`);
    const count = lines.length;
    await new Promise((next) => setTimeout(next, 300));
    assert.equal(lines.length, count);
    assert.ok(alive(pid));
  } finally {
    if (pid > 0) process.kill(pid, "SIGKILL");
  }
});

test("AC1: a late exit with held pipes cannot move the absolute deadline", async () => {
  const [limit, grace] = [1000, 1000];
  const kill = ChildProcess.prototype.kill;
  // SIGTERM is lost and SIGKILL takes effect 0.7 grace late, as with a process stuck in the kernel.
  const slow = mock.method(ChildProcess.prototype, "kill", function (this: ChildProcess, signal?: NodeJS.Signals) {
    if (signal === "SIGKILL") setTimeout(() => kill.call(this, signal), 0.7 * grace);
    return true;
  });
  const lines: string[] = [];
  try {
    const run = await runCli(process.execPath, ["-e", holding("setInterval(() => {}, 1000);")], dir, limit, (line) => lines.push(line), process.env, grace);
    assert.match(run.killed ?? "", /^timeout after 1000 ms/);
    assert.equal(run.cleanup, "pipes-held");
    assert.ok(run.durationMs < limit + 2 * grace + 400, `${run.durationMs} ms`);
  } finally {
    slow.mock.restore();
    if (Number(lines[0]) > 0) process.kill(Number(lines[0]), "SIGKILL");
  }
});

test("AC1: a clean exit has no cleanup note and keeps an unterminated last line; a missing binary settles", async () => {
  const lines: string[] = [];
  const run = await node('process.stdout.write("a\\nb"); process.exitCode = 3;', (line) => lines.push(line));
  assert.deepEqual([run.killed, run.cleanup, run.code, lines], [undefined, undefined, 3, ["a", "b"]]);
  const missing = await runCli(join(dir, "none"), [], dir, 20_000, () => {}, process.env, GRACE);
  assert.match(missing.killed ?? "", /did not start: .*ENOENT/);
});

test("AC2: recoverable error then successful completion -> one finished result", async () => {
  for (const provider of providers) {
    const out = await provider.spawn(request("recovered"));
    assert.deepEqual([out.status, out.result, out.error, out.failure], ["finished", "DONE", undefined, undefined], provider.id);
  }
});

test("AC2: a terminal error keeps the failure when stale output follows", async () => {
  const codex = await codexProvider.spawn(request("terminal"));
  assert.deepEqual([codex.status, codex.error, codex.failure?.reason], ["error", "usage limit reached", "quota-reached"]);
});

test("AC2: an error without a recovery stays a failure", async () => {
  assert.equal((await codexProvider.spawn(request("cut"))).error, "stream disconnected");
});

test("AC2: a terminal failure without words is a failure", async () => {
  assert.equal((await codexProvider.spawn(request("wordless"))).status, "error");
});

test("AC2: timeout followed by stale output -> failure retained", async () => {
  for (const provider of providers) {
    const out = await provider.spawn(request("late-output"));
    assert.deepEqual([out.status, out.failure?.reason], ["error", "timeout"], provider.id);
    assert.match(out.error ?? "", /^timeout after 2500 ms/);
  }
});
