/*
 * ---metadata---
 * type: test
 * @description: GAT-04 acceptance cases (ADR 0022 decision 4) on real files: the engine finds the quoted line itself (AC1), a claim it cannot verify is a LOW assumption and carries no decision alone (AC3), the evidence counts only for the plan it was written for (AC4). A published quote is found on a public web page (AC2; refusals in gat-04-web.test.ts); without the web adapter a URL verifies nothing.
 * @depends: features/gates/index.ts, testkit/gate-ux.test.ts, testkit/gate-tasks.test.ts, testkit/gate-tools.test.ts, testkit/web-page.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: AC2 (GAT-04b)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, copyFileSync, linkSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { agent, code, INPUT, record, user } from "./testkit/gate-tasks.test.ts";
import { says, tools } from "./testkit/gate-tools.test.ts";
import { DATA, DECISION, GUESS, LINE, PUBLISHED, RULE, uiTask, uxer, uxData } from "./testkit/gate-ux.test.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { writeState } from "./testkit/hooks/session-gate.test.ts";
import { html, site } from "./testkit/web-page.test.ts";

const reason = (out: { ok: true } | gates.Refusal) => (out.ok ? "ok" : `${out.code} ${out.reason}`);
const quoting = (claim: gates.UxClaim, evidence: Partial<gates.Evidence>): gates.UxClaim => ({ ...claim, evidence: { ...claim.evidence!, ...evidence } });

test("AC1: workspace analytics data with matching line", async () => {
  const t = uiTask();
  const done = record(await t.submit([DATA]));
  assert.deepEqual([done.gate, done.revision], ["ux", 2]);
  const { ux, actions } = t.status();
  assert.deepEqual(ux?.claims, [{ ...DATA, status: "verified" }]);
  assert.deepEqual(actions, [{ event: "submit-ux", to: "ux", by: "ux", via: "gate_submit_ux" }, { event: "approve", to: "approved", by: "user" }]);
  // Another way to type the path is the same source; several whole lines are one quote.
  const again = record(await t.submit([quoting(DATA, { source: join(t.root, "docs/../docs/usage.csv"), quote: `date,event,count\n  ${LINE}\n` })]));
  assert.deepEqual([again.gate, t.status().ux?.claims[0].evidence?.source], ["ux", "docs/usage.csv"]);
});

test("AC1 negative: another role or data outside workspace -> refused", async () => {
  const t = uiTask();
  const before = t.read();
  for (const actor of [agent("engineer"), agent("planner"), agent("critic"), user]) assert.equal(code(await t.submit([DATA], {}, actor)), "not-allowed");
  const out = mkdtempSync(join(tmpdir(), "gat04-out-"));
  writeFileSync(join(out, "usage.csv"), `${LINE}\n`);
  symlinkSync(join(out, "usage.csv"), join(t.root, "docs/linked.csv"));
  // Also a LOW claim may not name data that is not there.
  for (const source of [join(out, "usage.csv"), "../usage.csv", "docs/linked.csv", "docs/none.csv", "docs", "https://example.com/usage.csv"]) {
    assert.match(reason(await t.submit([{ ...PUBLISHED, id: "UX9" }, { ...quoting(DATA, { source }), confidence: "LOW" }])), /^bad-evidence EDT-06: UX1: /, source);
  }
  assert.equal(code(await t.submit([DATA], { revision: 7 })), "stale");
  assert.equal(t.read(), before);
  gates.openTask(t.boot(), { ...INPUT, id: "EDT-07" }, agent("planner"));
  assert.equal(code(await t.submit([DATA], { task: "EDT-07", revision: 1 })), "illegal-move", "a task without a user interface takes none");
});

test("AC1 negative: a part of a line, a paraphrase, a scrap or a repetition of the plan proves nothing", async () => {
  const t = uiTask();
  const before = t.read();
  writeFileSync(join(t.root, "docs/plan.md"), `# plan\n${LINE}\n`);
  writeFileSync(join(t.root, "docs/binary.csv"), `${LINE}\n\0`);
  const cases: Array<[gates.UxClaim, RegExp]> = [
    [quoting(DATA, { quote: "checkout_abandoned,412" }), /no whole line/],
    [quoting(DATA, { quote: `${LINE}\n2026-12-03,x,1` }), /no whole line/],
    [quoting(DATA, { quote: "{ }" }), /too short/],
    [quoting(DATA, { source: "docs/plan.md" }), /no evidence for the plan/],
    [quoting(PUBLISHED, { quote: "Keep the users informed about what goes on" }), /word for word/],
    [quoting(PUBLISHED, { quote: "eep users informed about what is going on" }), /word for word/],
    [quoting(PUBLISHED, { quote: "Heuristics" }), /too short/],
    [quoting(PUBLISHED, { source: "docs/none.md" }), /does not exist/],
    [quoting(PUBLISHED, { source: "https://example.com/guideline" }), /cannot open web pages yet/],
    [{ ...GUESS, confidence: "MEDIUM" }, /names no evidence/]
  ];
  for (const [claim, why] of cases) {
    const said = reason(await t.submit([claim]));
    assert.match(said, new RegExp(`^bad-evidence EDT-06: ${claim.id} \\(${claim.confidence}\\): `), said);
    assert.match(said, why);
  }
  assert.match(reason(await t.submit([quoting(DATA, { source: "docs/binary.csv" })])), /no readable text file/);
  assert.equal(t.read(), before);
});

test("AC1 negative: a link or copy of the plan, a word cut at a rare letter, and a malformed URL prove nothing (review 1 F1-F3)", async () => {
  const t = uiTask();
  const before = t.read();
  writeFileSync(join(t.root, "docs/plan.md"), `# plan\n${LINE}\n`);
  linkSync(join(t.root, "docs/plan.md"), join(t.root, "docs/hard.csv"));
  copyFileSync(join(t.root, "docs/plan.md"), join(t.root, "docs/copy.csv"));
  for (const source of ["docs/hard.csv", "docs/copy.csv"]) assert.match(reason(await t.submit([quoting(DATA, { source })])), /no evidence for the plan/, source);
  for (const source of ["https:example.org/../docs/guideline.md", "HTTPS:/docs/guideline.md", "file:docs/guideline.md"]) assert.match(reason(await t.submit([quoting(PUBLISHED, { source })])), /cannot open web pages yet/, source);
  // A letter outside the basic plane, a combining mark, on either side.
  for (const text of [`\u{10400}${RULE}`, `q\u0301${RULE}`, `${RULE}\u{10400}`, `${RULE}\u0301`]) {
    writeFileSync(join(t.root, "docs/cut.md"), text);
    assert.match(reason(await t.submit([quoting(PUBLISHED, { source: "docs/cut.md" })])), /word for word/, JSON.stringify(text));
  }
  assert.equal(t.read(), before);
  // Each holds the quote once; a sign that is no letter ends a word, with its marks (review 2 F5).
  for (const text of [`\u26a0\ufe0f${RULE}`, `\u{1F600}${RULE}\u{1F600}`, `"${RULE}".`]) {
    writeFileSync(join(t.root, "docs/cut.md"), text);
    assert.equal(code(await t.submit([quoting(PUBLISHED, { source: "docs/cut.md" })])), "ok", JSON.stringify(text));
  }
});

test("AC2: fixture published guideline with exact quote", async (context) => {
  const web = await site(context, { "guide.example/heuristics": html(`<h1>Heuristics</h1><p>Keep <b>users</b> informed\n about what is going&nbsp;on, always.</p>`) });
  const t = uiTask();
  const page = quoting(PUBLISHED, { source: "https://guide.example/heuristics" });
  record(await t.submit([PUBLISHED, { ...page, id: "UX5" }], {}, uxer, { ...t.boot(), page: web.open }));
  assert.deepEqual(t.status().ux?.claims, [{ ...PUBLISHED, status: "verified" }, { ...page, id: "UX5", status: "verified" }]);
});

test("AC3: verified HIGH plus explicitly LOW supporting assumption", async () => {
  const t = uiTask();
  const lost = { ...quoting(PUBLISHED, { quote: "Users never read more than one line" }), confidence: "LOW" as const };
  const done = record(await t.submit([DATA, GUESS, lost, { ...PUBLISHED, id: "UX4" }], { decisions: [DECISION, { id: "D2", decision: "keep it short", claims: ["UX4", "UX2"] }] }));
  assert.equal(done.gate, "ux");
  assert.deepEqual(t.status().ux?.claims.map((c) => [c.id, c.confidence, c.status, c.reason]), [
    ["UX1", "HIGH", "verified", undefined],
    ["UX3", "LOW", "assumption", "it names no evidence"],
    ["UX2", "LOW", "assumption", "the quote is not in the source word for word"],
    ["UX4", "MEDIUM", "verified", undefined]
  ]);
  assert.match(PUBLISHED.evidence!.quote, new RegExp(RULE), "the line break of the source does not matter");
});

test("AC3 negative: unverified HIGH or decision based only on assumptions -> blocked with claim IDs", async () => {
  const t = uiTask();
  const before = t.read();
  const wrong = quoting(DATA, { quote: "2026-12-01,checkout_abandoned,999" });
  const both = reason(await t.submit([wrong, { ...PUBLISHED, evidence: undefined }]));
  assert.match(both, /UX1 \(HIGH\): the quote is no whole line of the source; UX2 \(MEDIUM\): it names no evidence/);
  const decided = async (decisions: gates.UxDecision[]) => reason(await t.submit([DATA, GUESS], { decisions }));
  assert.match(await decided([DECISION, { id: "D2", decision: "x", claims: ["UX3"] }]), /no verified claim carries D2 \(it rests on UX3\)/);
  assert.match(await decided([{ ...DECISION, claims: ["UX1", "UX8"] }]), /D1 rests on a claim that is not in the report/);
  assert.match(await decided([{ ...DECISION, claims: [] }]), /name every design decision/);
  assert.match(await decided([]), /name every design decision/, "a report without a decision carries none");
  assert.match(await decided([DECISION, DECISION]), /D1 used twice/);
  assert.match(reason(await t.submit([DATA, DATA])), /UX1 used twice/);
  assert.match(reason(await t.submit([], { decisions: [DECISION] })), /every claim needs/);
  assert.equal(t.read(), before);
});

test("AC4: verified UI revision", async () => {
  const t = uiTask();
  assert.match(says(t.boot(), "approve EDT-06") ?? "", /needs its UX evidence first/);
  record(await t.submit([DATA]));
  assert.match(says(t.boot(), "approve EDT-06") ?? "", /EDT-06 is approved for/);
  assert.equal(t.task().approval?.sha256, t.status().ux?.plan);
  assert.equal(record(gates.requestMove(t.boot(), { task: "EDT-06", to: "implementing", revision: 3 }, agent("engineer"))).gate, "implementing");
  // Without a user interface nothing changes: the user approves the planned task.
  gates.openTask(t.boot(), { ...INPUT, id: "EDT-07" }, agent("planner"));
  assert.match(says(t.boot(), "approve EDT-07") ?? "", /EDT-07 is approved for/);
});

test("AC4 negative: changed decision references -> old evidence cannot authorize it", async () => {
  const t = uiTask();
  record(await t.submit([DATA]));
  appendFileSync(join(t.root, "docs/plan.md"), "D1 now rests on UX2\n");
  assert.match(says(t.boot(), "approve EDT-06") ?? "", /was not approved: .*needs its UX evidence first/);
  assert.deepEqual([t.task().gate, t.status().ux, t.task().history.at(-1)?.event], ["planned", undefined, "plan-changed"]);
  record(await t.submit([DATA]));
  assert.match(says(t.boot(), "approve EDT-06") ?? "", /is approved for/);
  // Changed while the sources are read: nothing is stored for either plan.
  const u = uiTask();
  const deps = u.boot();
  const before = u.read();
  const slow = { ...deps, places: { ...deps.places, text: (path: string) => (appendFileSync(join(u.root, "docs/plan.md"), "x"), deps.places.text(path)) } };
  assert.equal(code(await u.submit([DATA], {}, uxer, slow)), "plan-changed");
  assert.equal(u.read(), before);
});

test("AC1, AC4 negative: hand-edited evidence is a broken record; the tool acts for the session on record", async () => {
  const t = uiTask();
  const { call } = tools(t.boot(), { ux: { persona: "uxer", model: "m" }, dev: { persona: "engineer", model: "m" } });
  const input = { task: "EDT-06", revision: 1, claims: [DATA], decisions: [{ ...DECISION, claims: ["UX1"] }] };
  assert.equal((await call("gate_submit_ux", { ...input, session: "dev" })).code, "not-allowed");
  assert.equal((await call("gate_submit_ux", { ...input, session: "ux" })).record.gate, "ux");
  says(t.boot(), "approve EDT-06");
  const good = t.task();
  const stands = (ux: unknown) => {
    const task = structuredClone(good) as unknown as { history: Array<{ ux?: unknown }> };
    task.history[1].ux = ux;
    writeFileSync(t.file("EDT-06"), JSON.stringify(task));
    return code(gates.taskStatus(t.boot(), "EDT-06"));
  };
  const real = uxData(t.boot());
  assert.equal(stands(real), "ok", "control");
  for (const ux of [undefined, { ...real, plan: "a".repeat(64) }, { ...real, claims: [{ ...DATA, status: "assumption", reason: "x" }] }, { ...real, decisions: [null] }]) assert.equal(stands(ux), "broken-record", JSON.stringify(ux));
  const session_id = `gat04-${randomUUID()}`;
  writeState(session_id, { persona: "uxer", begun: { provider: "claude", model: "m" } });
  const allow = (session: string) => {
    const out = handle("/ws", { hook_event_name: "PreToolUse", session_id, tool_name: "mcp__rheingold__gate_submit_ux", tool_input: { task: "EDT-06", session } });
    return out.kind === "verdict" && out.verdict.allow;
  };
  assert.deepEqual([allow(session_id), allow("another")], [true, false]);
});
