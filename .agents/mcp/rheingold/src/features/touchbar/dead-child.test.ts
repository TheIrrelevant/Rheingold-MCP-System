/*
 * ---metadata---
 * type: test
 * @description: dead-child-close AC1, AC2 (Touchbar ADR 0010 amendment 4): any hook event removes a child record whose own process (origin.pids[0]) is gone, working or stopped; controls: a live child, an adult record with a dead pid, a child without origin, the current session's own record, and a rule without the alive port all stay.
 * @depends: features/touchbar/logic.ts, features/touchbar/rules.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HookEvent } from "../../kernel/index.ts";
import { isDeadChild, type TouchbarRecord, type TouchbarStore } from "./logic.ts";
import { touchbarRule } from "./rules.ts";

const NOW = 1_797_847_000_000;
const DEAD = 71398;
const LIVE = 65177;
const alive = (pid: number) => pid !== DEAD;

const rec = (host: TouchbarRecord["host"], session: string, child: boolean, pid?: number, phase: TouchbarRecord["phase"] = "working"): TouchbarRecord => ({
  v: 1, host, session, cwd: "/w", phase, phaseSince: NOW - 60_000, turnStartedAt: NOW - 60_000, updatedAt: NOW - 60_000,
  tool: null, child, inWorkspace: true, ...(pid ? { origin: { pids: [pid, 65246, 1753] } } : {})
}) as TouchbarRecord;

function store(): TouchbarStore & { files: Map<string, TouchbarRecord> } {
  const files = new Map<string, TouchbarRecord>();
  return { files, read: (n) => files.get(n), write: (n, r) => void files.set(n, r), remove: (n) => void files.delete(n), list: () => [...files.keys()], sweepDue: () => false };
}

const ev: HookEvent = { session: "me", payload: { cwd: "/w" }, host: "claude" };

test("AC1: a child record whose process is gone is removed at the next event, working or stopped", () => {
  const s = store();
  s.files.set("agy.cd52.json", rec("agy", "cd52", true, DEAD, "working"));
  s.files.set("codex.cd53.json", rec("codex", "cd53", true, DEAD, "stopped"));
  const rule = touchbarRule({ store: s, now: () => NOW, child: false, origin: () => ({ pids: [LIVE] }), home: "/Users/u", bootAt: () => 0, alive });
  rule.onPostTool?.({ ...ev, tool: "Bash", input: {}, response: {} } as never);
  assert.deepEqual([...s.files.keys()], ["claude.me.json"]);
});

test("AC2: a live child, an adult with a dead pid and a child without origin stay", () => {
  const s = store();
  s.files.set("agy.live.json", rec("agy", "live", true, LIVE));
  s.files.set("codex.adult.json", rec("codex", "adult", false, DEAD));
  s.files.set("codex.bare.json", rec("codex", "bare", true));
  const rule = touchbarRule({ store: s, now: () => NOW, child: false, origin: () => ({ pids: [LIVE] }), home: "/Users/u", bootAt: () => 0, alive });
  rule.onStop?.({ ...ev } as never);
  assert.deepEqual([...s.files.keys()].sort(), ["agy.live.json", "claude.me.json", "codex.adult.json", "codex.bare.json"]);
});

test("AC2 control: the current session's own record is never removed; without the alive port nothing is removed", () => {
  const own = store();
  const rule = touchbarRule({ store: own, now: () => NOW, child: true, origin: () => ({ pids: [DEAD] }), home: "/Users/u", bootAt: () => 0, alive });
  rule.onStop?.({ ...ev, session: "kid", host: "agy" } as never);
  assert.ok(own.files.has("agy.kid.json"));
  const old = store();
  old.files.set("agy.cd52.json", rec("agy", "cd52", true, DEAD));
  touchbarRule({ store: old, now: () => NOW, child: false, origin: () => undefined, home: "/Users/u", bootAt: () => 0 }).onStop?.({ ...ev } as never);
  assert.ok(old.files.has("agy.cd52.json"));
  assert.equal(isDeadChild(undefined, alive), false);
  assert.equal(isDeadChild(rec("agy", "x", true, 1), () => false), false, "pid 1 never counts");
});
