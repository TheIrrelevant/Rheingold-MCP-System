/*
 * ---metadata---
 * type: test
 * @description: GRL-03 acceptance tests (ADR 0023), played through the live hook and tools: no verdict on a UI task before the ux role saw the built screen (AC1), no pass while a decision is unmet (AC2), only for the submitted commits and the approved plan (AC3), every decision once (AC4), only the ux role in a session of its own (AC5), old records and tasks without a screen as before (AC6), the approval names the user interface (AC7), the instructions (AC8), the file that shows it (AC9), the answers (AC10).
 * @layer: test
 * @depends: features/gates/index.ts, testkit/gate-screen.test.ts, testkit/gate-rehearsal.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: on the rehearsal kit, file times set by the test, races and a root repo (review 1)
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { answered, FOUND, PASS } from "./testkit/gate-rehearsal.test.ts";
import { child, CLAIMS, instruction, MET, PIXELS, planned, REVISE, rooted, SHOT, submitted, UNMET, vanishing, type Input } from "./testkit/gate-screen.test.ts";
import { agent, code, INPUT } from "./testkit/gate-tasks.test.ts";

test("AC1: no verdict before the screen check", () => submitted(async (t) => {
  for (const input of [{}, REVISE]) await t.no("no-screen", [/EDT-06.* \| .*gate_submit_ux/], ...t.judge(input));
  await t.see();
  await t.ok(...t.judge());
  assert.equal(t.record().gate, "done");
}));

test("AC2: an unmet decision stops the pass", async () => {
  await submitted(async (t) => {
    await t.see(UNMET);
    await t.no("no-screen", [/D1.* \| .*from round 2 on with a failure: as its command.*as its output/], ...t.judge());
    assert.equal(t.record().round, 0);
    await t.see();
    await t.ok(...t.judge());
    assert.equal(t.record().gate, "done", "uxer looked again");
  });
  await submitted(async (t) => {
    await t.see(UNMET);
    await t.ok(...t.judge(REVISE));
    assert.deepEqual([t.record().round, (await t.status()).review?.phase], [1, "fix"]);
    await answered(t);
    t.shoot();
    await t.see(UNMET);
    const late = { location: SHOT, impact: "D1 is not met", evidence: "no state" };
    await t.no("bad-review", [/failure with command and output/], ...t.judge({ ...PASS, verdict: "revise", findings: [late] }));
    await t.ok(...t.judge({ ...PASS, verdict: "revise", findings: [{ ...late, failure: { command: "gate_status EDT-06", output: `D1 met: false, seen: no state, file: ${SHOT}` } }] }));
    assert.deepEqual([t.record().round, t.record().findings.map((f) => [f.id, f.state]), (await t.status()).review?.phase], [2, [["CR-1", "verified"], ["CR-2", "open"]], "held"]);
  });
});

test("AC3: new commits need a new look", async () => {
  await submitted(async (t) => {
    const old = t.screens(MET);
    await t.see();
    await t.ok(...t.judge(REVISE));
    await answered(t);
    t.shoot();
    await t.no("no-screen", [/EDT-06/], ...t.judge(PASS));
    for (const input of [old, { screens: [MET] }]) await t.no("obsolete", [], "uxer", "gate_submit_ux", input);
    await t.see();
    await t.ok(...t.judge(PASS));
    assert.equal(t.record().gate, "done");
  });
  await submitted(async (t) => {
    const seen = t.screens(MET);
    t.work();
    await t.no("obsolete", [], "uxer", "gate_submit_ux", seen);
  });
  await submitted(async (t) => {
    await t.see();
    writeFileSync(join(t.w.root, INPUT.plan), "# another plan\n");
    t.prompt("planner", "approve EDT-06");
    await t.ok("uxer", "gate_submit_ux", CLAIMS());
    assert.match(t.prompt("planner", "approve EDT-06"), /is approved/);
    await t.ok("engineer", "gate_request_transition", { to: "implementing" });
    await t.submit();
    assert.equal((await t.status()).screen, undefined, "the same commits, another plan");
    await t.no("no-screen", [], ...t.judge());
  });
});

test("AC4: every decision once", async () => {
  await submitted(async (t) => {
    const send = (code: string, words: RegExp[], input: Input) => t.no(code, words, "uxer", "gate_submit_ux", input);
    for (const [views, id] of [[[], /D1/], [[MET, UNMET], /D1/], [[MET, { ...MET, decision: "D2" }], /D2/]] as const) await send("bad-evidence", [id], t.screens(...views));
    await send("bad-evidence", [/two reports/], { ...t.screens(MET), ...CLAIMS() });
    await send("illegal-move", [], CLAIMS());
    await t.see();
    const { event, screen } = t.record().history.at(-1)!;
    assert.deepEqual([event, screen], ["check-screen", { commits: t.heads(), views: [{ ...MET, sha256: createHash("sha256").update(PIXELS).digest("hex") }] }]);
  });
  await planned(true, async (t) => t.no("illegal-move", [], "uxer", "gate_submit_ux", t.screens(MET)));
});

test("AC5: only the ux role in a session of its own", () => submitted(async (t) => {
  for (const name of ["engineer", "critic"]) await t.no("not-allowed", [], name, "gate_submit_ux", t.screens(MET));
  t.start("engineer", "uxer", true);
  await t.no("not-allowed", [/session worked on the task/], "engineer", "gate_submit_ux", t.screens(MET));
  await t.see();
  const { told, call } = child(t);
  assert.match(told, /this child works on EDT-06/);
  assert.equal((await call(t.screens(MET))).ok, true);
  assert.deepEqual(t.record().history.slice(-2).map((e) => [e.event, e.by.session === "kid"]), [["check-screen", false], ["check-screen", true]]);
}));

test("AC6: old records and tasks without a screen stay as they are", async () => {
  await submitted(async (t) => {
    assert.equal((await t.status()).actions.some((a) => a.event === "check-screen"), false);
    await t.no("illegal-move", [], "uxer", "gate_submit_ux", t.screens(MET));
    await t.ok(...t.judge());
    assert.equal(t.record().gate, "done");
  }, false);
  await submitted(async (t) => {
    await t.see();
    await t.ok(...t.judge());
    const stored = t.record();
    const read = (record: object) => (writeFileSync(t.w.file("EDT-06"), JSON.stringify(record)), t.status());
    const history = stored.history.filter((e) => e.event !== "check-screen").map((e, i) => ({ ...e, revision: i + 1 }));
    assert.equal((await read({ ...stored, revision: history.length, history })).task?.gate, "done", "done before this gate");
    const edited = async (change: (e: gates.HistoryEntry) => object) => (await read({ ...stored, history: stored.history.map((e) => ({ ...e, ...change(e) })) })).code;
    const { screen, ux } = Object.assign({}, ...stored.history) as Required<gates.HistoryEntry>;
    const { file: _file, ...bare } = screen.views[0];
    assert.equal(await edited(() => ({})), undefined);
    assert.equal(await edited((e) => (e.screen ? { screen: { ...screen, views: [bare] } } : {})), "broken-record");
    assert.equal(await edited((e) => (e.event === "submit" ? { screen } : {})), "broken-record");
    assert.equal(await edited((e) => (e.ux ? { ux: { ...ux, decisions: [...ux.decisions, { ...ux.decisions[0], id: "D2" }] } } : {})), "broken-record", "D2 has no view (CR-3)");
  });
});

test("AC7: the approval names the user interface", async () => {
  await planned(false, async (t) => {
    assert.equal(t.prompt("planner", "approve EDT-06"), "Gates: EDT-06 is approved for docs/plan.md as it is now (revision 2), without a user interface.");
    await t.ok("engineer", "gate_request_transition", { to: "implementing" });
    assert.match(t.prompt("planner", "approve EDT-06"), /^Gates: EDT-06 was not approved: (?!.*user interface)/s);
  });
  await planned(true, async (t) => {
    assert.match(t.prompt("planner", "approve EDT-06"), /^Gates: EDT-06 was not approved: (?!.*user interface).*needs its UX evidence first/s);
    await t.ok("uxer", "gate_submit_ux", CLAIMS());
    assert.equal(t.prompt("planner", "approve EDT-06"), "Gates: EDT-06 is approved for docs/plan.md as it is now (revision 3), with a user interface.");
  });
});

const SKILL = [/`check-screen`/];
const LATE = /from round 2[^\n]*`gate_status` call[^\n]*view of the decision/i;
const SAID: Record<string, RegExp[]> = {
  "rules/gates.md": [/^\| screen check[^\n]*uxer[^\n]*`check-screen`/m, /`no-screen`/, /outside the repos[^\n]*after the submission/, LATE],
  "personas/uxer/identity.md": [/before the approval/, /before the verdict/],
  "skills/critic/code-review/SKILL.md": [...SKILL, LATE],
  ...Object.fromEntries(["uxer/ux-review", "root/dev-story", "builder/component-build"].map((name) => [`skills/${name}/SKILL.md`, SKILL]))
};
const unsaid = (read: (path: string) => string) => Object.keys(SAID).filter((path) => !SAID[path].every((word) => word.test(read(path))));

test("AC8: the instructions name the screen check", { skip: "needs the private workspace" }, () => {
  assert.deepEqual(unsaid(instruction), []);
  for (const [path, words] of Object.entries(SAID)) for (const word of words) {
    assert.deepEqual(unsaid((asked) => (asked === path ? instruction(asked).replace(new RegExp(word, `${word.flags}g`), "") : instruction(asked))), [path], `${path} without ${word}`);
  }
  assert.throws(() => instruction("rules/none.md"), /ENOENT/);
});

test("AC9: the file is new, its own and unchanged", () => submitted(async (t) => {
  const at = (path: string) => join(t.w.root, path);
  const both = (file: string) => t.screens({ ...MET, file }, { ...MET, decision: "D2", file });
  const outside = join(t.w.locks, "shot.png");
  writeFileSync(outside, PIXELS);
  for (const [path, after] of [["repos/app/shot.png", 1000], [".agents/shot.png", 1000], ["docs/same.png", 0], ["docs/old.png", -1]] as const) t.shoot(after, path);
  symlinkSync(at("repos/app/shot.png"), at("docs/link.png"));
  for (const [file, named = file] of [["docs/none.png"], ["docs"], [outside], [INPUT.plan], [".agents/shot.png"], ["repos/app/shot.png"], ["docs/link.png", "repos/app/shot.png"], ["docs/same.png"], ["docs/old.png"]]) {
    await t.no("bad-evidence", [new RegExp(named.replaceAll(".", "\\."))], "uxer", "gate_submit_ux", both(file));
  }
  rmSync(at("repos/app/shot.png"));
  await t.ok("uxer", "gate_submit_ux", both(SHOT));
  for (const change of [() => t.shoot(1000, SHOT, "other bytes"), () => rmSync(at(SHOT))]) {
    change();
    for (const input of [{}, REVISE]) await t.no("no-screen", [/docs\/shot\.png/], ...t.judge(input));
  }
  // Gone after the first look at it, while the verdict is on its way (CR-1).
  const [before, commits, { revision }] = [t.w.read(), t.heads(), t.record()];
  for (const [verdict, findings] of [["pass", []], ["revise", [FOUND]]] as const) {
    t.shoot();
    assert.equal(code(gates.submitReview(vanishing(t), { task: "EDT-06", revision, verdict, commits, findings, rulings: [] }, agent("critic"))), "no-screen", verdict);
  }
  assert.equal(t.w.read(), before);
  t.shoot();
  await t.ok(...t.judge());
}, true, ["D1", "D2"]));

test("AC9 negative: a repo at the workspace root owns every file (CR-2)", async () => assert.match(await rooted(), /^bad-evidence .*docs\/shot\.png belongs to the task/));

test("AC10: the answers say where the screen check stands", async () => {
  await submitted(async (t, first) => {
    assert.equal(first.answer, "yes: the checks passed, EDT-06 waits for the check of the built screen, then for the verdict");
    assert.match(String((await t.see(UNMET)).answer), /^no: .*D1/);
    assert.equal((await t.see()).answer, "yes: the built screen of EDT-06 meets every decision; the verdict can be given");
    const { screen, actions } = await t.status();
    assert.deepEqual([screen?.commits, screen?.views.map(({ sha256: _sha, ...view }) => view)], [t.heads(), [MET]]);
    assert.deepEqual(actions.filter((a) => a.event === "check-screen"), [{ event: "check-screen", to: "review", by: "ux", via: "gate_submit_ux" }]);
  });
  await submitted(async (_t, first) => assert.equal(first.answer, "yes: the checks passed, EDT-06 waits for the verdict"), false);
});
