/*
 * ---metadata---
 * type: test
 * @description: GAT-01b visible failures (AC5): one line per failed rule and event from the engine to each host's reply and stderr, run through the real hook entry with a broken session record.
 * @depends: hook.ts, plugins/notices.ts, hosts/reply.ts, features/session/store.ts, infra/fakes.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkGenerate } from "./features/generate/logic.ts";
import { createSessionStore } from "./features/session/index.ts";
import { mergeOutcomes, reply, runHook } from "./hosts/index.ts";
import { memoryTempStore } from "./infra/fakes.ts";
import { createPaths } from "./infra/paths.ts";
import { noticeText, type HookRule, type Outcome } from "./kernel/index.ts";
import { withNotices } from "./plugins/notices.ts";

const boom = (): never => {
  throw new Error("boom");
};
const run = (rules: HookRule[], hook_event_name: string): Outcome =>
  withNotices({ error: () => undefined }, (log) => (payload) =>
    runHook(rules, { paths: createPaths("/ws"), session: createSessionStore(memoryTempStore()), applyEdit: () => undefined, log }, payload)
  )({ hook_event_name, session_id: "s", tool_name: "Bash", tool_input: { command: "ls" }, prompt: "hi" });

test("AC5: broken optional rule -> one visible warning and other rules run", () => {
  const rules: HookRule[] = [
    { id: "broken", description: "", onPreTool: boom, onAllowed: boom, onPrompt: boom, onStop: boom },
    { id: "guard", description: "", onPrompt: () => "from guard", onPreTool: () => ({ allow: true }) }
  ];
  const allowed = run(rules, "PreToolUse");
  assert.equal(allowed.kind === "verdict" && allowed.verdict.allow, true);
  const shown = JSON.parse(reply("claude", { hook_event_name: "PreToolUse" }, allowed)) as Record<string, string>;
  assert.deepEqual(Object.keys(shown), ["systemMessage"], "a warning, no permission decision");
  assert.equal(shown.systemMessage.match(/^- rule broken: /gm)?.length, 1, "two failed handlers, one line");
  assert.match(shown.systemMessage, /boom/);
  const asked = run(rules, "UserPromptSubmit");
  assert.equal(asked.kind === "context" && asked.text, "from guard");
  const stop = JSON.parse(reply("claude", { hook_event_name: "Stop" }, run(rules, "Stop"))) as Record<string, string>;
  assert.equal(stop.decision, undefined, "a warning never blocks Stop");
  assert.equal(run([rules[1]], "PreToolUse").failed, undefined);
});

test("AC5: one patch on several files reports a failed rule once (review 1, F7)", () => {
  const one = (...failed: [string, string][]): Outcome => ({ kind: "verdict", verdict: { allow: true }, failed: failed.map(([source, message]) => ({ source, message })) });
  const merged = mergeOutcomes([one(["rule arch", "A"]), one(["rule arch", "B"], ["rule vault", "C"])]);
  assert.equal(noticeText(merged.failed ?? []).match(/^- /gm)?.length, 2);
  const deny: Outcome = { kind: "verdict", verdict: { allow: false, reason: "no" } };
  assert.deepEqual(mergeOutcomes([one(), deny]), deny, "the first denial still wins");
});

test("AC5: unreadable authority -> no inferred approval or silent success", () => {
  const lines: string[] = [];
  const log = { error: (message: string) => void lines.push(message) };
  const temp = memoryTempStore();
  assert.equal(checkGenerate(createSessionStore({ ...temp, read: boom }, log), "the user", "s", "mcp__krea-ai__generate_image").allow, false);
  const malformed: Record<string, unknown> = { approvedPosts: "13", generateApproved: "true", archApproved: 1, profileUnlocked: "yes", persona: ["karl"], touched: "/r", routeSwitch: { family: "GPT" }, stopBlocks: "3" };
  for (const [key, value] of Object.entries(malformed)) {
    temp.write("session", key, JSON.stringify({ persona: "karl", [key]: value }));
    lines.length = 0;
    assert.deepEqual(createSessionStore(temp, log).read(key), {}, `${key} (review 1, F5)`);
    assert.match(lines.join(), new RegExp(`${key} has the wrong type.*persona_select`));
  }
});

const TMP = mkdtempSync(join(tmpdir(), "gat01b-hosts-"));

/** One event of a session whose stored record is broken, through the real entry. */
function broken(host: string, event: string): { wire: string; err: string } {
  const id = `${event}-1`.toLowerCase();
  mkdirSync(join(TMP, "rheingold-state"), { recursive: true });
  writeFileSync(join(TMP, "rheingold-state", `${host}_${id}.json`), "{broken");
  const agy = { hookEventName: event, conversationId: id, lastUserInput: "hi", toolCall: { name: "run_command", args: { CommandLine: "ls" } } };
  const other = { hook_event_name: event, session_id: id, conversation_id: id, prompt: "hi", tool_name: "Bash", tool_input: { command: "ls" }, command: "ls" };
  const env = { ...process.env, TMPDIR: TMP, RHEINGOLD_CHILD: "", RHEINGOLD_NO_CALENDAR: "1", RHEINGOLD_TOUCHBAR_DIR: join(TMP, "bar"), RHEINGOLD_TOUCHBAR_APP: "" };
  const r = spawnSync(process.execPath, ["--experimental-strip-types", join(import.meta.dirname, "hook.ts"), host], { input: JSON.stringify(host === "agy" ? agy : other), encoding: "utf8", env });
  assert.equal(r.status, 0);
  return { wire: r.stdout, err: r.stderr };
}

test("AC5: every host gets the diagnostic once, in the reply or on stderr (review 1, F6)", () => {
  /** Host, event, and whether the reply itself can carry the line. */
  const cases: [string, string, boolean][] = [
    ["claude", "UserPromptSubmit", true], ["claude", "PreToolUse", true], ["claude", "Stop", true],
    ["codex", "UserPromptSubmit", true], ["codex", "PreToolUse", true],
    ["cursor", "beforeSubmitPrompt", false], ["cursor", "preToolUse", true], ["cursor", "stop", false],
    ["agy", "PreInvocation", true], ["agy", "PreToolUse", true], ["agy", "Stop", false]
  ];
  for (const [host, event, carried] of cases) {
    const { wire, err } = broken(host, event);
    const name = `${host} ${event}`;
    assert.equal(err.match(/Rheingold hooks degraded/g)?.length, 1, `${name}: once on stderr: ${err}`);
    assert.equal(err.match(/^- session state: /gm)?.length, 1, name);
    assert.doesNotMatch(err, /ExperimentalWarning/, name);
    assert.match(err, /do not read its silence as an approval/, name);
    assert.equal(/hooks degraded/.test(wire), carried, `${name}: ${wire}`);
    if (event === "beforeSubmitPrompt") assert.deepEqual(JSON.parse(wire), { continue: true });
  }
});
