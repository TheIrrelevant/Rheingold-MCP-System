/*
 * ---metadata---
 * type: test
 * @description: REL-09 (step file docs/active/rheingold/agent-reliability/agent-reliability-09.md), AC1 and AC2: a plan that is not sound writes neither the calendar nor the file and names its lines, an empty schedule only shows what a removal would take. In-memory file, recording calendar; the real one is never reached.
 * @depends: features/plan/index.ts, infra/fakes.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: cases of reviews 1 and 2
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSchedule, createPlanStore, readPlan, syncPlanCalendar, type PlanProblem } from "./features/plan/index.ts";
import { createHasher, createPaths } from "./infra/index.ts";
import { fixedClock } from "./infra/clock.ts";
import { memoryFs } from "./infra/fakes.ts";
import type { CalendarResult } from "./kernel/index.ts";

const FILE = "/ws/masterplan.md";
const DAY = new Date(2026, 11, 23, 9);
const PLAN = `---
calendar: Work
---

# Masterplan

## 🟦 Daily Jobs

<!--
Tags, in any subsection:
  [date: 2026-11-05]   one day
-->

### Monthly

<!-- calendar-view:month:start -->
- **Thu 24.12**
  - ⚪ old
<!-- calendar-view:month:end -->

### Weekly

<!-- calendar-view:week:start -->
| [Wed 23.12] |
<!-- calendar-view:week:end -->

- [weekly: tue,thu] Replies
- [weekly: fri; until 2026-10-30] Ended series

### Dated Tasks

- [date: 2026-12-24] Analytics <!-- by hand -->
- [date: 2027-01-09 10:00] Cancel the plan

### Monthly Routines

- [monthly: end] Reports

## 🟥 Now

- [ ] @x An item
`;
const ROWS = /^- \[(?:daily|weekly|monthly|date).*\n/gm;
const EMPTY = PLAN.replace(ROWS, "");

function run(text: string, events: CalendarResult = { ok: true, events: [] }) {
  const fs = memoryFs({ [FILE]: text });
  const store = createPlanStore(fs, createPaths("/ws"));
  const sent: Array<{ calendar: string; titles: string[] }> = [];
  const calendar = {
    read: () => events,
    sync: (name: string, json: string) => (sent.push({ calendar: name, titles: JSON.parse(json).items.map((item: { title: string }) => item.title) }), { ok: true })
  };
  const out = syncPlanCalendar({ store, calendar, clock: fixedClock(DAY), hash: createHasher() });
  return { out, sent, after: fs.read(FILE), problems: (out.problems ?? []) as PlanProblem[] };
}

/** Swaps one text that must be there. */
function swap(from: string, to: string, text = PLAN): string {
  assert.ok(text.includes(from), from);
  return text.replace(from, to);
}

test("AC1: valid schedule -> the complete desired set is sent once", () => {
  const { out, sent, after } = run(PLAN);
  assert.equal(out.ok, true);
  assert.deepEqual(sent, [{ calendar: "Work", titles: ["Replies", "Analytics <!-- by hand -->", "Cancel the plan", "Reports"] }]);
  assert.doesNotMatch(after ?? "", /⚪ old/);
  assert.deepEqual(after?.match(ROWS), PLAN.match(ROWS));
  assert.equal(run(swap("<!-- calendar-view:month:start -->\n- **Thu 24.12**\n  - ⚪ old\n<!-- calendar-view:month:end -->\n", "")).sent.length, 1);
});

const WEEK_END = "<!-- calendar-view:week:end -->";
const MONTH_END = "<!-- calendar-view:month:end -->";
const UNSOUND: Array<[what: string, text: string, row: string]> = [
  ["missing section", swap("Daily Jobs", "Routine"), ""],
  ["second section", swap("## 🟥 Now", "## Calendar\n\n## 🟥 Now"), "## Calendar"],
  ["file cut in the section", PLAN.slice(0, PLAN.indexOf("### Dated Tasks")), "## 🟦 Daily Jobs"],
  ["subsection raised to a section", swap("### Dated Tasks", "## Dated Tasks"), "- [date: 2027-01-09 10:00] Cancel the plan"],
  ["end marker lost", swap(WEEK_END, ""), "<!-- calendar-view:week:start -->"],
  ["start marker lost", swap("<!-- calendar-view:week:start -->", ""), WEEK_END],
  ["marker twice", swap(WEEK_END, `${WEEK_END}\n<!-- calendar-view:week:start -->\n${WEEK_END}`), WEEK_END],
  ["marker not in its exact form", swap(WEEK_END, "<!--calendar-view:week:end-->"), "<!--calendar-view:week:end-->"],
  ["unknown view", swap(WEEK_END, `${WEEK_END}\n<!-- calendar-view:year:start -->\n<!-- calendar-view:year:end -->`), "<!-- calendar-view:year:start -->"],
  ["marker outside the section", `${PLAN}${WEEK_END}\n`, WEEK_END],
  ["row inside a view", swap(`${WEEK_END}\n\n- [weekly: tue,thu] Replies`, `- [weekly: tue,thu] Replies\n${WEEK_END}\n`), "- [weekly: tue,thu] Replies"],
  ["views crossed", swap("### Dated Tasks", `${MONTH_END}\n### Dated Tasks`, swap(MONTH_END, "")), "<!-- calendar-view:week:start -->"],
  ["comment that does not end", swap("-->\n\n### Monthly", "\n\n### Monthly"), "<!--"],
  ["row inside a comment", swap("- [monthly: end] Reports", "<!--\n- [monthly: end] Reports\n-->"), "- [monthly: end] Reports"],
  ["malformed tag", swap("[monthly: end]", "[monthly: last]"), "- [monthly: last] Reports"],
  ["dash lost", swap("- [monthly: end]", "[monthly: end]"), "[monthly: end] Reports"],
  ["long dash", swap("- [monthly: end]", "\u2013 [monthly: end]"), "\u2013 [monthly: end] Reports"],
  ["no space after the dash", swap("- [monthly: end]", "-[monthly: end]"), "-[monthly: end] Reports"],
  ["letter in the place of the dash", swap("- [monthly: end]", "x [monthly: end]"), "x [monthly: end] Reports"],
  ["two rows in one line", swap("Replies\n- [weekly: fri", "Replies - [weekly: fri"), "- [weekly: tue,thu] Replies - [weekly: fri; until 2026-10-30] Ended series"],
  ["comma lost between weekdays", swap("tue,thu", "tue thu"), "- [weekly: tue thu] Replies"],
  ["comma lost, days run together", swap("tue,thu", "tuethu"), "- [weekly: tuethu] Replies"],
  ["bold row inside a view", swap(MONTH_END, `- **Call Pat**\n${MONTH_END}`), "- **Call Pat**"],
  ["numbered row inside a view", swap(MONTH_END, `1. Call Pat\n${MONTH_END}`), "1. Call Pat"],
  ["untagged row inside a view", swap(MONTH_END, `- Call Pat\n${MONTH_END}`), "- Call Pat"],
  ["comment after the section that does not end", `${PLAN}<!-- later\n- [daily] B\n`, "<!-- later"],
  ["schedule heading in a comment before the real one", swap("## 🟦 Daily Jobs", "<!--\n## Calendar\n-->\n\n## 🟦 Daily Jobs"), "## Calendar"],
  ["unknown view with a dash", swap(WEEK_END, `${WEEK_END}\n<!-- calendar-view:two-week:start -->\n<!-- calendar-view:two-week:end -->`), "<!-- calendar-view:two-week:start -->"]
];

for (const [what, text, row] of UNSOUND) {
  test(`AC1: ${what} -> zero native mutations, the file stays, the row is named`, () => {
    const { out, sent, after, problems } = run(text);
    assert.equal(out.ok, false);
    assert.deepEqual(sent, []);
    assert.equal(after, text);
    const named = problems.find((problem) => problem.row === row);
    assert.ok(named, JSON.stringify(problems));
    if (row) assert.equal(text.split("\n")[named.line - 1].trim(), row);
  });
}

test("AC1: what a person may write is not refused, and the views the sync writes pass the next one", () => {
  const own = swap("- [monthly: end] Reports", "- [monthly: end] [Ops] Reports, not [daily](x.md)\n[Guide]: docs/guide.md\n[a link](x.md)");
  const tasks = "- [daily] Review [daily] tag\n- [weekly: wednesday] Review <!-- follow up with the office tomorrow morning, then once more on the phone -->\n- [daily] **[daily]** report\n";
  const text = `${swap("### Monthly Routines\n\n", `### Monthly Routines\n\n${tasks}`, own)}\n## Calendar migration\n\n<!--\n## Calendar\n-->\n`;
  const first = run(text);
  assert.deepEqual(first.problems, []);
  assert.match(first.after ?? "", /- 🟢 \[Ops\] Reports/);
  assert.deepEqual(run(first.after ?? "").problems, []);
});

test("AC1: at the session start an unsound plan is not rewritten and its problem is shown", () => {
  const crossed = UNSOUND.find(([what]) => what === "views crossed")![1];
  const fs = memoryFs({ [FILE]: crossed });
  const plan = readPlan(createPlanStore(fs, createPaths("/ws")), DAY, true, "the user");
  assert.equal(fs.read(FILE), crossed);
  assert.ok(plan.recurring.invalid.some((line) => /^line \d+: .*has not ended here/.test(line)), plan.recurring.invalid.join("\n"));
  const typo = memoryFs({ [FILE]: swap("[monthly: end]", "[monthly: last]") });
  assert.deepEqual(readPlan(createPlanStore(typo, createPaths("/ws")), DAY, true, "the user").recurring.invalid, ["- [monthly: last] Reports"]);
  assert.doesNotMatch(typo.read(FILE) ?? "", /⚪ old/);
});

const EVENTS: CalendarResult = {
  ok: true,
  events: [
    { title: "Replies", fromPlan: true, calendar: "Work" },
    { title: "Replies", fromPlan: true, calendar: "Work" },
    { title: "Dentist", fromPlan: false, calendar: "Work" },
    { title: "Other plan", fromPlan: true, calendar: "Home" }
  ]
};

test("AC2: explicit empty validated fixture -> preview managed removals, nothing is written", () => {
  assert.deepEqual(checkSchedule(EMPTY), []);
  for (const text of [EMPTY, swap("### Dated Tasks\n", "### Dated Tasks\n- [weekly: fri; until 2026-10-30] Ended series\n", EMPTY)]) {
    const { out, sent } = run(text, EVENTS);
    assert.deepEqual(sent, []);
    assert.equal(out.ok, true);
    assert.equal(out.preview, true);
    assert.deepEqual(out.wouldRemove, ["Replies"]);
  }
});

test("AC2: truncated input or uncertain empty set -> events stay and the error is shown", () => {
  for (const text of [EMPTY.slice(0, EMPTY.indexOf("### Weekly")), swap(WEEK_END, "", EMPTY), swap("Daily Jobs", "Routine", EMPTY)]) {
    const { out, sent } = run(text, EVENTS);
    assert.deepEqual(sent, []);
    assert.equal(out.ok, false);
    assert.equal(out.wouldRemove, undefined);
    assert.ok((out.problems as PlanProblem[]).length > 0);
  }
  const unread = run(EMPTY, { ok: false, error: "denied" });
  assert.equal(unread.out.ok, false);
  assert.match(String(unread.out.error), /nothing was changed: denied/);
  assert.deepEqual(unread.sent, []);
});
