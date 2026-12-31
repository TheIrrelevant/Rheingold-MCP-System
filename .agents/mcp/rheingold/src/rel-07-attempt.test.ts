/*
 * ---metadata---
 * type: test
 * @description: REL-07 AC2 and AC3 (step file docs/active/rheingold/agent-reliability/agent-reliability-07.md) on real git repositories: repeated end requests, a close that certifies no later one, and Stop letting go without calling the session closed. AC1 is in rel-07.test.ts.
 * @layer: test
 * @depends: testkit/session-repos.test.ts, features/session/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-07b)
 */
import assert from "node:assert/strict";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { MAX_STOP_BLOCKS } from "./features/session/index.ts";
import { writeState } from "./testkit/hooks/session-gate.test.ts";
import { edit, git, workspace } from "./testkit/session-repos.test.ts";

const OK = '{"ok": true}';
const SUMMARY = /^The session is NOT closed, and this is the last reminder/;

function session() {
  const w = workspace();
  const say = (prompt: string) => void w.engine({ hook_event_name: "UserPromptSubmit", session_id: w.session_id, prompt });
  return {
    ...w, say,
    /** An edit of this session, and its commit when a message is given. */
    change: (repo: string, message?: string) => {
      w.shell(`cd ${repo}`, () => edit(w.at(`${repo}/a.ts`)));
      if (message) w.shell(`cd ${repo}`, () => git(w.at(repo), "commit", "-qam", message));
    },
    /** One session_end; without an answer the host reports none to the hook. */
    close: (tool_response?: string) => {
      const call = { session_id: w.session_id, tool_name: "mcp__rheingold__session_end", tool_input: { remaining: false, session: w.session_id } };
      w.engine({ ...call, hook_event_name: "PreToolUse" });
      if (tool_response) w.engine({ ...call, hook_event_name: "PostToolUse", tool_response });
    },
    saved: (name: string, file: string) => void w.engine({ hook_event_name: "PostToolUse", session_id: w.session_id, tool_name: `mcp__rheingold__${name}`, tool_input: { project: "p" }, tool_response: JSON.stringify({ file }) }),
    /** The answers of Stop until it lets go, at most ten. */
    stops: () => {
      const blocks: string[] = [];
      for (let text = w.stop(); text && blocks.length < 10; text = w.stop()) blocks.push(text);
      return blocks;
    }
  };
}

test("AC2: same request repeated -> at most three Stop blocks and one unresolved summary", () => {
  const s = session();
  s.change("lib");
  s.end();
  const blocks = [s.stop()];
  assert.match(s.end(), /^The session is still NOT closed(?![\s\S]*Next:)[\s\S]*SESSION END PROTOCOL/, "the request again, in the middle of the attempt; the summary comes once");
  blocks.push(...s.stops());
  s.end();
  s.say("what is open?");
  s.end();
  blocks.push(...s.stops());
  assert.equal(blocks.length, MAX_STOP_BLOCKS);
  assert.deepEqual(blocks.map((text) => SUMMARY.test(text)), [false, false, true]);
  assert.deepEqual([s.state().ended, s.state().leftOpen?.length], [undefined, 2]);
});

test("AC2: when something else is open, the request is a new attempt with a check of its own", () => {
  const s = session();
  s.change("lib");
  s.end();
  s.close(OK);
  assert.equal(s.stops().length, MAX_STOP_BLOCKS);
  s.shell("cd lib", () => git(s.at("lib"), "commit", "-qam", "w"));
  assert.doesNotMatch(s.end(), /still NOT closed/);
  const blocks = s.stops();
  assert.equal(blocks.length, MAX_STOP_BLOCKS);
  assert.match(blocks[0], /lib: commits not pushed[\s\S]*session_end has not passed yet/, "what passed before is not carried over");
});

test("AC2 negative: previous successful close -> cannot certify a new attempt", () => {
  const s = session();
  s.end();
  s.saved("experience_add", ".agents/experience/a.md");
  s.close(OK);
  assert.equal(s.stop(), "");
  assert.deepEqual(s.state().leftOpen, []);
  assert.match(s.end(), /already closed/, "the same request right after changes nothing");
  assert.equal(s.stop(), "");
  assert.equal(s.state().receipts?.length, 1);
  s.say("one more thing");
  const { receipts, ended, ending, stopBlocks, leftOpen } = s.state();
  assert.deepEqual([receipts, ended, ending, stopBlocks, leftOpen], [undefined, undefined, undefined, undefined, undefined]);
  assert.equal(s.stop(), "", "work goes on, nothing is asked");
  assert.match(s.end(), /SESSION END PROTOCOL/);
  assert.match(s.stop(), /session_end has not passed yet/);
  // A session_end nobody asked for certifies no attempt either.
  const early = session();
  early.close(OK);
  early.end();
  assert.match(early.stop(), /session_end has not passed yet/);
});

test("AC3: missing upstream -> blocked summary and next safe action", () => {
  const s = session();
  git(s.at("app"), "checkout", "-qb", "topic");
  s.change("app", "w");
  s.shell("cd app", () => (git(s.at("app"), "checkout", "-q", "main"), [1, 2, 3, 4].forEach((n) => git(s.at("app"), "commit", "-q", "--allow-empty", "--date=2030-01-01", "-m", `${n}`))));
  s.change("lib");
  s.end();
  const last = s.stops().at(-1) ?? "";
  assert.match(last, SUMMARY);
  assert.match(last, /app: commits not pushed: .* and 1 more\n {2}Next: ask the user whether topic may be pushed; only then/);
  assert.match(last, /lib: uncommitted changes.*\n {2}Next: commit these files by name, or say why they stay/);
  assert.match(last, /- session_end has not passed yet\n {2}Next: call experience_add, then call handoff_write if work remains, then call session_end/);
  assert.match(last, /tell the user, in their language, that the session is not closed/);
  s.shell("cd lib", () => git(s.at("lib"), "commit", "-qam", "w"));
  s.end();
  assert.match(s.stops().at(-1) ?? "", /lib: commits not pushed.*\n {2}Next: push them; if that is refused or not wanted, leave the commits/);
});

test("AC3 negative: retry exhaustion -> never marked successful by exhaustion alone", () => {
  const s = session();
  git(s.at("app"), "checkout", "-qb", "topic");
  s.change("app", "w");
  s.end();
  s.close(OK);
  assert.equal(s.stops().length, MAX_STOP_BLOCKS);
  assert.equal(s.stop(), "", "it may stop");
  assert.match(s.state().leftOpen?.join() ?? "", /app: commit [0-9a-f]{40}$/, "and is not closed");
  assert.match(s.end(), /still NOT closed/);
  // The way out: the user allows the push, and the next Stop finds the close complete.
  s.say("yes, push it");
  s.shell("cd app", () => git(s.at("app"), "push", "-q", "-u", "origin", "topic"));
  assert.equal(s.stop(), "");
  assert.deepEqual(s.state().leftOpen, []);
  assert.match(s.end(), /already closed/);
});

test("AC2: the list is the session's own files and commits, not the words it is told in", () => {
  const s = session();
  const make = (...names: string[]) => s.shell("cd lib", () => names.forEach((name) => writeFileSync(s.at(`lib/${name}`), name)));
  make(...[..."abcdefghij"].map((name) => `${name}.txt`));
  s.end();
  assert.equal(s.stops().length, MAX_STOP_BLOCKS);
  writeFileSync(s.at("lib/other.txt"), "of somebody else");
  assert.match(s.end(), /still NOT closed/, "work of others is no news");
  assert.deepEqual(s.stops(), []);
  s.shell("cd lib", () => rmSync(s.at("lib/j.txt")));
  make("k.txt");
  assert.doesNotMatch(s.end(), /still NOT closed/, "ten files again, but not the same ones");
  assert.equal(s.stops().length, MAX_STOP_BLOCKS);
});

test("AC2 negative: a later session_end that is refused, or without an answer, takes the earlier pass away", () => {
  for (const answer of ['{"ok": false}', undefined]) {
    const s = session();
    s.end();
    s.close(OK);
    s.close(answer);
    assert.match(s.stop(), /session_end has not passed yet/);
  }
});

test("AC2 negative: a pass no Stop has judged (cut off, or from older hooks) does not close the next task", () => {
  for (const leftOpen of [undefined, ["session_end has not passed yet"]]) {
    const s = session();
    writeState(s.session_id, { ...s.state(), ending: true, ended: true, stopBlocks: 1, leftOpen });
    s.say("a new task");
    assert.match(s.stop(), /session_end has not passed yet/);
    assert.doesNotMatch(s.end(), /already closed/);
  }
});

test("AC3: the next step fits what is missing and spares what others wrote", () => {
  const s = session();
  appendFileSync(s.at("lib/a.ts"), "// before\n");
  s.change("lib");
  s.saved("experience_add", ".agents/experience/a.md");
  s.end();
  const last = s.stops().at(-1) ?? "";
  assert.match(last, /Next: commit the files of this session by name; of a\.ts only its own part, and where that cannot be told apart leave the file/);
  assert.match(last, /Next: call handoff_write if work remains, then call session_end/);
});
