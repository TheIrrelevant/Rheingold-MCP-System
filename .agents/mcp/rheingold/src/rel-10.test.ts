/*
 * ---metadata---
 * type: test
 * @description: REL-10a (step file docs/active/rheingold/agent-reliability/agent-reliability-10.md), AC1 and AC2: days, times and windows that cannot be stop the sync, a date keeps to its window, and monthly rows on the 29th or 30th fall on the same days in the plan and in the calendar. In-memory file, recording calendar.
 * @depends: features/plan/index.ts, infra/fakes.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: cases of reviews 1 and 2
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlanStore, recurringDue, syncPlanCalendar, type CalendarItem, type PlanProblem } from "./features/plan/index.ts";
import { fixedClock } from "./infra/clock.ts";
import { memoryFs } from "./infra/fakes.ts";
import { createHasher, createPaths } from "./infra/index.ts";

const planOf = (rows: string): string => `---\ncalendar: Work\n---\n## Daily Jobs\n${rows}\n## Now\n`;

function run(rows: string, today: Date) {
  const sent: CalendarItem[][] = [];
  const calendar = { read: () => ({ ok: true, events: [] }), sync: (_name: string, json: string) => (sent.push(JSON.parse(json).items), { ok: true }) };
  const store = createPlanStore(memoryFs({ "/ws/masterplan.md": planOf(rows) }), createPaths("/ws"));
  const out = syncPlanCalendar({ store, calendar, clock: fixedClock(today), hash: createHasher() });
  return { out, sent, items: sent[0] ?? [], dates: (sent[0] ?? []).map((item) => item.date) };
}

/** The days from `first` to `last` on which the plan itself says the row is due. */
function planDays(rows: string, first: Date, last: Date): string[] {
  const days: string[] = [];
  for (const day = new Date(first); day <= last; day.setDate(day.getDate() + 1)) {
    const due = recurringDue(planOf(rows), day);
    if (due.due.length) days.push(due.today.slice(0, 10));
  }
  return days;
}

const WINTER = new Date(2026, 11, 23, 9);

test("AC1: valid leap day inside window -> same plan and export", () => {
  const row = "- [date: 2028-02-29 09:30; from 2028-02-01; until 2028-02-29] Leap";
  const { out, items } = run(row, WINTER);
  assert.equal(out.ok, true);
  assert.deepEqual(items.map(({ date, time }) => [date, time]), [["2028-02-29", "09:30"]]);
  assert.deepEqual(planDays(row, new Date(2028, 1, 1), new Date(2028, 2, 31)), ["2028-02-29"]);
});

for (const [what, tag] of [
  ["impossible date", "date: 2026-02-30"],
  ["leap day in a common year", "date: 2027-02-29"],
  ["month 13", "date: 2026-13-05"],
  ["day zero", "date: 2027-01-00"],
  ["one impossible date of two", "date: 2027-01-09,2027-02-30"],
  ["invalid time", "date: 2027-01-09 25:10"],
  ["invalid minutes", "date: 2027-01-09 10:60"],
  ["invalid time of a series", "weekly: mon; 24:00"],
  ["impossible start of the window", "daily; from 2026-02-31"],
  ["impossible end of the window", "daily; until 2027-04-31"],
  ["window that ends before it starts", "weekly: mon; from 2027-02-01; until 2027-01-01"],
  ["date after its window", "date: 2027-01-09; until 2027-01-01"],
  ["date before its window", "date: 2027-01-09; from 2027-02-01"],
  ["two times", "monthly: 15; 18:00; 19:00"],
  ["time in the tag and after it", "date: 2027-01-09 10:00; 11:00"],
  ["empty name after a comma", "daily: weekdays,"],
  ["empty name before a comma", "daily: ,weekdays"],
  ["two starts", "daily; from 2027-01-01; from 2027-02-01"]
]) {
  test(`AC1: ${what} -> no invalid event, the row is named`, () => {
    const { out, sent } = run(`- [daily] Good\n- [${tag}] Bad`, WINTER);
    assert.deepEqual(sent, []);
    assert.equal(out.ok, false);
    assert.deepEqual((out.problems as PlanProblem[]).map(({ line, row }) => [line, row]), [[6, `- [${tag}] Bad`]]);
  });
}

test("AC1: of several dates only those inside the window are exported, an ended series is no mistake", () => {
  const { out, dates } = run("- [date: 2027-01-09,2027-03-01; until 2027-02-01] A\n- [weekly: fri; until 2026-10-30] Ended", WINTER);
  assert.equal(out.ok, true);
  assert.deepEqual(dates, ["2027-01-09"]);
  assert.equal(run("- [date: 2027-01-09 9:05] A", WINTER).items[0].time, "09:05");
});

test("AC1: an hour the clock skips on its day is no time, the same hour on another day is", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    assert.deepEqual(run("- [date: 2027-03-28 02:30] A", WINTER).sent, []);
    assert.equal(run("- [date: 2027-03-28 03:00] A\n- [date: 2027-03-27 02:30] B\n- [date: 2027-10-31 02:30] C", WINTER).items.length, 3);
    assert.deepEqual(run("- [date: 2027-03-28,2027-03-29 02:30; from 2027-03-29] A", WINTER).dates, ["2027-03-29"]);
    process.env.TZ = "Australia/Lord_Howe";
    assert.deepEqual(run("- [date: 2027-10-03 02:15] A", WINTER).sent, []);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("AC2: February in a non-leap year -> expected last-day occurrence", () => {
  assert.deepEqual(run("- [monthly: 30; from 2026-12-01; until 2027-04-30] Rent", WINTER).dates, ["2026-12-30", "2027-01-30", "2027-02-28", "2027-03-30", "2027-04-30"]);
  assert.deepEqual(run("- [monthly: 29; from 2027-02-01; until 2027-03-31] Rent", WINTER).dates, ["2027-02-28", "2027-03-29"]);
  const leap = new Date(2027, 11, 1);
  assert.deepEqual(run("- [monthly: 30; from 2028-02-01; until 2028-02-29] Rent", leap).dates, ["2028-02-29"]);
  assert.deepEqual(run("- [monthly: 29,30; from 2028-02-01; until 2028-03-31] Rent", leap).dates, ["2028-02-29", "2028-03-29", "2028-03-30"]);
});

test("AC2: March monthly 30 -> no extra March 31 occurrence, plan and calendar name the same days", () => {
  for (const tag of ["30", "29", "29,30", "30,end", "1,29", "30,31"]) {
    const { items, dates } = run(`- [monthly: ${tag}] Rent`, WINTER);
    assert.deepEqual(dates, planDays(`- [monthly: ${tag}] Rent`, new Date(2026, 9, 1), new Date(2027, 11, 23)), tag);
    assert.ok(items.every((item) => item.rrule === undefined), tag);
    assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  }
  assert.ok(!run("- [monthly: 30] Rent", WINTER).dates.includes("2027-03-31"));
  assert.equal(run("- [monthly: 30] Rent", new Date(2026, 11, 30, 9)).dates.at(-1), "2027-12-30");
});

test("AC2: the single dates keep their ids from day to day; other monthly rows stay one repeating event", () => {
  const ids = (today: Date) => new Map(run("- [monthly: 30; 18:00] Rent", today).items.map((item) => [item.date, item.id]));
  const [first, next] = [ids(WINTER), ids(new Date(2027, 0, 31, 9))];
  for (const [date, id] of next) if (first.has(date)) assert.equal(id, first.get(date));
  assert.ok(next.has("2028-01-30"));
  const rules = run("- [monthly: 31] A\n- [monthly: end] B\n- [monthly: start,28] C", WINTER).items.map((item) => item.rrule);
  assert.deepEqual(rules, [{ freq: "monthly", monthDays: [-1] }, { freq: "monthly", monthDays: [-1] }, { freq: "monthly", monthDays: [1, 28] }]);
});
