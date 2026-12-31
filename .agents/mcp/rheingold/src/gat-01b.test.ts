/*
 * ---metadata---
 * type: test
 * @description: GAT-01b durable hook state (ADR 0022 decision 1): child identity only from the trusted launch and state per host and exact id (AC3), locked atomic updates with recovery (AC4). AC5 is in gat-01b-hosts.test.ts.
 * @depends: kernel/session-key.ts, infra/atomic-file.ts, infra/temp-store.ts, features/session, features/spawn, testkit/hooks/adapters.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-01b)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createSessionStore } from "./features/session/index.ts";
import { checkGenerate, onGeneratePrompt } from "./features/generate/logic.ts";
import { onSubagentStop } from "./features/spawn/index.ts";
import { updateLocked } from "./infra/atomic-file.ts";
import { createHasher, createTempStore } from "./infra/index.ts";
import { memoryTempStore } from "./infra/fakes.ts";
import { NO_SESSION, scopeTemp, sessionKey } from "./kernel/index.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { readState, writeState } from "./testkit/hooks/session-gate.test.ts";

const hash = createHasher();
const MARKER = "[rheingold persona=engineer]\nTASK: x";
const prompt = (session_id: string, text: string) => ({ hook_event_name: "UserPromptSubmit", session_id, prompt: text });

test("AC3: trusted child start -> child identity", () => {
  const id = `b3-${randomUUID()}`;
  handle("/ws", prompt(id, MARKER), { child: true });
  assert.equal(readState(id).child, true);
  const bare = `b3-${randomUUID()}`;
  handle("/ws", prompt(bare, "TASK: x"), { child: true });
  assert.equal(readState(bare).child, true, "the launch decides, not the marker");
});

test("AC3: pasted marker in parent or absent identity -> no child conversion or shared unknown state", () => {
  const parent = `b3-${randomUUID()}`;
  writeState(parent, { persona: "engineer" });
  handle("/ws", prompt(parent, `why does this fail?\n${MARKER}`));
  assert.equal(readState(parent).child, undefined);
  const fresh = `b3-${randomUUID()}`;
  handle("/ws", prompt(fresh, MARKER));
  assert.equal(readState(fresh).persona, undefined, "a pasted marker locks no persona");

  const raw = memoryTempStore();
  const claude = createSessionStore(scopeTemp(raw, hash, "claude"));
  claude.patch(NO_SESSION, "session", "persona", "engineer");
  assert.deepEqual(claude.read(NO_SESSION), {}, "no id, no state");
  assert.equal(raw.read("session", NO_SESSION), undefined);
});

test("AC3: state belongs to one host and one exact id; an older record hands over no permission", () => {
  const raw = memoryTempStore();
  const store = (host: "claude" | "codex") => createSessionStore(scopeTemp(raw, hash, host));
  store("claude").patch("a:b", "session", "persona", "engineer");
  for (const id of ["a_b", "a/b", "A:b", "a:b "]) assert.deepEqual(store("claude").read(id), {}, id);
  assert.deepEqual(store("codex").read("a:b"), {});
  assert.equal(new Set(["ab", "AB", "a_b", "a-b"].map((id) => sessionKey(hash, "claude", id)?.toLowerCase())).size, 4);
  const d = hash.sha1("a:b");
  for (const id of [`h-${d}`, d, `-${d}`]) assert.deepEqual(store("claude").read(id), {}, "a hashed id is no plain id (review 1, F1)");
  store("claude").patch("abc", "session", "persona", "engineer");
  for (const id of ["claude-abc", "claude_abc"]) assert.deepEqual(store("codex").read(id), {}, "a current record is no old one (review 1, F1)");
  raw.write("session", "old-1", JSON.stringify({ persona: "nyx", child: true, generateApproved: true }));
  assert.deepEqual(store("claude").read("old-1"), { persona: "nyx" });
  raw.write("session", "claude_fresh", JSON.stringify({ persona: "karl", generateApproved: true }));
  assert.deepEqual(store("claude").read("fresh"), {}, "an old raw name is no current key (review 2, F1)");
});

const base = () => mkdtempSync(join(tmpdir(), "gat01b-"));
const module = (path: string) => JSON.stringify(pathToFileURL(join(import.meta.dirname, path)).href);
const writer = (dir: string, key: string, owner: string, value: string) => `
  const { createTempStore } = await import(${module("infra/index.ts")});
  const { createSessionStore } = await import(${module("features/session/index.ts")});
  const store = createSessionStore(createTempStore(${JSON.stringify(dir)}));
  for (let i = 0; i < 25; i++) { store.patch("s", ${JSON.stringify(owner)}, ${JSON.stringify(key)}, ${value}); store.patch("s", "session", "stopBlocks", (n) => (n ?? 0) + 1); }`;

test("AC4: two concurrent disjoint updates -> both survive restart", async () => {
  const dir = base();
  const jobs = [["persona", "session", '"engineer"'], ["generateApproved", "generate", "true"], ["archApproved", "arch", "true"], ["mode", "modes", '"agency"']];
  const codes = await Promise.all(
    jobs.map(([key, owner, value]) => new Promise((done) => spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", writer(dir, key, owner, value)], { stdio: "inherit" }).on("close", done)))
  );
  assert.deepEqual(codes, [0, 0, 0, 0]);
  assert.deepEqual(createSessionStore(createTempStore(dir)).read("s"), { persona: "engineer", generateApproved: true, archApproved: true, mode: "agency", stopBlocks: 100 });
  assert.deepEqual(readdirSync(join(dir, "rheingold-session")), ["s.json"], "no lock or temp file stays");
});

test("AC4: interrupted writer -> last complete record retained without resetting grants", async () => {
  const dir = base();
  const store = createSessionStore(createTempStore(dir));
  store.patch("s", "generate", "generateApproved", true);
  const file = join(dir, "rheingold-session", "s.json");
  const lock = join(dir, "rheingold-session-locks", "s.lock");
  // A writer that stops inside its update: it has read the record and holds the lock.
  const code = `const { updateLocked } = await import(${module("infra/atomic-file.ts")});
    updateLocked(${JSON.stringify(file)}, ${JSON.stringify(lock)}, () => { process.stdout.write("in"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); return "stale"; });`;
  const stuck = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code]);
  await new Promise((done) => stuck.stdout.once("data", done));
  assert.throws(() => updateLocked(file, lock, () => "{}", 60), /stayed locked/, "a paused owner keeps its lock (review 1, F3)");
  assert.equal(store.read("s").generateApproved, true, "reading needs no lock");
  store.patch("other", "session", "persona", "nyx");
  assert.equal(store.read("other").persona, "nyx", "a stuck writer holds up only its own session (review 2, F9)");
  store.beginTurn("s", "second");
  assert.equal(checkGenerate(store, "the user", "s", "mcp__krea-ai__generate_image").allow, false, "the next prompt ends the grant without the lock (review 2, F9)");
  const gone = new Promise((done) => stuck.once("close", done));
  stuck.kill("SIGKILL");
  await gone;
  writeFileSync(`${file}.half.tmp`, '{"generateAppr');
  store.patch("s", "session", "persona", "engineer");
  assert.deepEqual(store.read("s"), { persona: "engineer" });
  onGeneratePrompt(store, "the user", "s", "go generate");
  store.patch("s", "session", "stopBlocks", 1);
  assert.equal(store.read("s").generateApproved, true, "a grant lasts through its own prompt");
});

test("AC4: a broken record is reported and set aside, no other session is touched (review 1, F2)", () => {
  const dir = base();
  const reports: string[] = [];
  const store = createSessionStore(createTempStore(dir), { error: (message) => void reports.push(message) });
  store.patch("x-corrupt", "session", "persona", "karl");
  writeFileSync(join(dir, "rheingold-session", "x.json"), '{"generateApproved":tr');
  assert.deepEqual(store.read("x"), {}, "nothing is inferred from a broken record");
  store.patch("x", "session", "persona", "nyx");
  assert.deepEqual(store.read("x"), { persona: "nyx" });
  assert.deepEqual(store.read("x-corrupt"), { persona: "karl" });
  assert.equal(readFileSync(join(dir, "rheingold-session-corrupt", "x.json"), "utf8"), '{"generateApproved":tr');
  assert.match(reports.join("\n"), /persona_select/);
});

test("AC4: two agents that stop together each report their own start (review 1, F4)", () => {
  const spawned = (task: string) => ({ type: "clara", model: "sonnet", task, before: "3%", at: 1 });
  const store = createSessionStore(memoryTempStore());
  store.patch("s", "spawn", "pendingSpawns", [spawned("A"), spawned("B")]);
  const stale = store.read("s");
  const rows: string[] = [];
  // Both stops read the record before either changes it.
  const session = { read: () => stale, patch: store.patch };
  const deps = { names: { userName: "the user", knowledge: "VAULT" }, usage: { read: () => undefined }, transcript: { tail: () => undefined, text: () => undefined }, session, log: { append: (_head: string, row: string) => void rows.push(row) } };
  for (let i = 0; i < 2; i++) onSubagentStop(deps, "s", "clara", undefined, 5, new Date(0));
  assert.match(rows[0], /\| A \|/);
  assert.match(rows[1], /\| B \|/);
  assert.deepEqual(store.read("s").pendingSpawns, []);
});
