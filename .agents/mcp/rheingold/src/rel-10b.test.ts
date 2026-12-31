/*
 * ---metadata---
 * type: test
 * @description: REL-10b (step file docs/active/rheingold/agent-reliability/agent-reliability-10.md), AC3: rows and days that stand twice are one event, nothing is made outside the window of the sync, and the decision of native/calendar.swift itself, compiled here and run in its check mode, which never asks for the calendar. The events live in a fake.
 * @depends: features/plan/index.ts, infra/fakes.ts, native/calendar.swift
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (REL-10b)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createPlanStore, syncPlanCalendar, type CalendarItem } from "./features/plan/index.ts";
import { fixedClock } from "./infra/clock.ts";
import { memoryFs } from "./infra/fakes.ts";
import { createHasher, createPaths, packageDir } from "./infra/index.ts";

type Found = { id: string; series: string; title: string; start: string; rule: string; detached: boolean };
type Decision = { ok: boolean; error?: string; make: string[]; remove: string[]; left: string[] };
const DAYS = { from: "2025-11-18", to: "2029-09-18" };

const skip = process.platform !== "darwin" || !existsSync("/usr/bin/swiftc") ? "needs macOS with swiftc" : false;
const dir = mkdtempSync(join(tmpdir(), "rel10b-"));
const bridge = join(dir, "bridge");
before(() => {
  if (!skip) execFileSync("/usr/bin/swiftc", ["-Onone", join(packageDir(), "native", "calendar.swift"), "-o", bridge], { stdio: "pipe", timeout: 180_000 });
});
after(() => rmSync(dir, { recursive: true, force: true }));

const raw = (body: object): Decision & { outside: string[] } => JSON.parse(execFileSync(bridge, ["check"], { input: JSON.stringify(body), encoding: "utf8", timeout: 20_000 }));
const check = (body: object): Decision => {
  const { outside: _outside, ...decision } = raw({ window: DAYS, ...body });
  return decision;
};
const event = (id: string, series: string, more: Partial<Found> = {}): Found => ({ id, series, title: "T", start: "2027-01-05", rule: "", detached: false, ...more });
const item = (id: string, more: object = {}) => ({ id, title: "T", date: "2027-01-05", ...more });

/** A calendar that does what the real bridge decides, and like it sees only events inside the window it is sent. */
function fakeCalendar(events: Found[] = []) {
  let made = 0;
  const payloads: Array<{ items: CalendarItem[]; window: { from: string; to: string } }> = [];
  const sync = (_name: string, json: string) => {
    const body = JSON.parse(json);
    payloads.push(body);
    const found = events.filter(({ start }) => start >= body.window.from && start <= body.window.to);
    const { make, remove } = check({ ...body, found });
    for (const series of remove) events.splice(events.findIndex((one) => one.series === series), 1);
    for (const id of make) {
      const { title, date } = body.items.find((one: CalendarItem) => one.id === id);
      events.push(event(id, `made-${(made += 1)}`, { title, start: date }));
    }
    return { ok: true, created: make.length, removed: remove.length };
  };
  return { events, payloads, calendar: { read: () => ({ ok: true, events: [] }), sync } };
}

function run(rows: string, fake: ReturnType<typeof fakeCalendar>, today = new Date(2026, 11, 23, 9)) {
  const store = createPlanStore(memoryFs({ "/ws/masterplan.md": `---\ncalendar: Work\n---\n## Daily Jobs\n${rows}\n## Now\n` }), createPaths("/ws"));
  return syncPlanCalendar({ store, calendar: fake.calendar, clock: fixedClock(today), hash: createHasher() });
}

const ROWS = "- [date: 2027-01-05] A\n- [date: 2027-01-05] A\n- [date: 2027-02-01,2027-02-01] B\n- [weekly: mon,monday] C\n- [date: 2031-01-09] Far\n- [date: 2024-01-09] Old\n- [daily; from 2030-06-01] Later";

test("AC3: two syncs with duplicate rows and far-future dates -> no duplicate creation", { skip }, () => {
  const fake = fakeCalendar();
  const first = run(ROWS, fake);
  assert.deepEqual(fake.events.map(({ title, start }) => `${start} ${title}`).sort(), ["2026-12-28 C", "2027-01-05 A", "2027-02-01 B"]);
  assert.equal(fake.payloads[0].items.length, 3);
  assert.deepEqual(first.outside, ["2031-01-09 Far", "2024-01-09 Old", "2030-06-01 Later"]);
  const second = run(ROWS, fake);
  assert.deepEqual([second.created, second.removed, fake.events.length], [0, 0, 3]);
  assert.deepEqual(fake.payloads[0].window, DAYS);
  assert.deepEqual(fake.payloads[0].items.find(({ title }) => title === "C")?.rrule, { freq: "weekly", days: [2] });
});

test("AC3: a far date is made once, when it comes inside the window; an old event is left alone outside it", { skip }, () => {
  const fake = fakeCalendar();
  const rows = "- [date: 2029-09-19] Far\n- [daily] X";
  assert.equal(run(rows, fake).created, 1);
  assert.equal(run(rows, fake, new Date(2026, 11, 24, 9)).created, 1);
  assert.equal(run(rows, fake, new Date(2026, 11, 25, 9)).created, 0);
  const old = fakeCalendar([event("d-gone", "s1", { start: "2025-11-17" })]);
  run("- [daily] X", old);
  assert.ok(old.events.some(({ series }) => series === "s1"));
});

test("AC3: every series of an id is reconciled: exact copies go, one stays, a row that is gone takes all of them", { skip }, () => {
  const found = [event("a", "s1"), event("a", "s1"), event("a", "s2"), event("a", "s3"), event("b", "s4"), event("b", "s5")];
  assert.deepEqual(check({ items: [item("a"), item("c")], found }), { ok: true, make: ["c"], remove: ["s2", "s3", "s4", "s5"], left: [] });
  assert.deepEqual(check({ items: [item("a")], found: [event("a", "s1"), event("a", "s1"), event("a", "s1")] }).remove, []);
});

test("AC3: unmanaged event or ambiguous recurring instance -> never silently removed", { skip }, () => {
  for (const other of [{ title: "Mine" }, { start: "2027-01-06" }, { rule: "daily" }]) {
    assert.deepEqual(check({ items: [item("a")], found: [event("a", "s1"), event("a", "s2", other)] }), { ok: true, make: [], remove: [], left: ["s2"] });
    assert.deepEqual(check({ items: [], found: [event("a", "s1"), event("a", "s2", other)] }), { ok: true, make: [], remove: [], left: ["s1", "s2"] });
  }
  const changed = event("a", "s1/one", { detached: true });
  assert.deepEqual(check({ items: [], found: [event("a", "s1"), changed] }), { ok: true, make: [], remove: [], left: ["s1", "s1/one"] });
  assert.deepEqual(check({ items: [], found: [changed] }).left, ["s1/one"]);
  assert.deepEqual(check({ items: [item("a")], found: [event("a", "s1"), changed] }), { ok: true, make: [], remove: [], left: ["s1/one"] });
  assert.deepEqual(check({ items: [item("a")], found: [event("a", "s1"), event("a", "s2"), changed] }).left, ["s2", "s1/one"]);
  assert.deepEqual(check({ items: [item("a")], found: [changed] }), { ok: true, make: ["a"], remove: [], left: ["s1/one"] });
  const mine = event("a", "s1", { title: "Mine" });
  assert.deepEqual(check({ items: [item("a")], found: [mine, event("a", "s2"), event("a", "s3")] }), { ok: true, make: [], remove: ["s3"], left: ["s2"] });
});

test("AC3: the payload of an older server, without a window, makes nothing far away either", { skip }, () => {
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const items = [item("far", { date: day(1010) }), item("old", { date: day(-410) }), item("near", { date: day(990) }), item("past", { date: day(-390) })];
  const out = raw({ items, found: [] });
  assert.deepEqual([out.make, out.outside], [["near", "past"], [`${day(1010)} T`, `${day(-410)} T`]]);
  const edges = [item("a", { date: DAYS.from }), item("b", { date: DAYS.to }), item("c", { date: "2025-11-17" }), item("d", { date: "2029-09-19" })];
  assert.deepEqual(check({ items: edges, found: [] }).make, ["a", "b"]);
});

test("AC3: an item the bridge cannot read stops it before anything is written", { skip }, () => {
  for (const bad of [{ date: "2027-02-30" }, { time: "25:10" }, { time: "10:60" }, { time: "10" }, { rrule: { freq: "yearly" } }, { title: undefined }]) {
    const out = check({ items: [item("a"), item("b", bad)], found: [] });
    assert.equal(out.ok, false);
    assert.match(out.error ?? "", /nothing was written/);
  }
  assert.deepEqual(check({ items: [item("a", { time: "10:00", rrule: { freq: "monthly", monthDays: [-1], until: "2027-05-31" } })], found: [] }).make, ["a"]);
});
