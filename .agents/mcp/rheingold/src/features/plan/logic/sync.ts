/*
 * ---metadata---
 * type: app-source
 * @description: Calendar use cases: plan_calendar_sync (plan items into the calendar named in the front matter, views refreshed; a plan that is not sound writes nothing, one without an event only shows what a removal would take) and calendar_read (events of every calendar for N days). Pure over PlanStore, Calendar, Clock and Hash.
 * @layer: business
 * @depends: kernel/ports.ts, features/plan/logic/{ports,calendar-items,check,query}.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: only events inside the window are sent, with the window (REL-10b)
 */
import type { Calendar, Clock, Hash } from "../../../kernel/index.ts";
import { planCalendar, planCalendarItems, syncWindow, type CalendarItem } from "./calendar-items.ts";
import { checkSchedule } from "./check.ts";
import type { PlanStore } from "./ports.ts";
import { refreshPlanView } from "./query.ts";

export interface CalendarEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  calendar: string;
  location: string;
  fromPlan: boolean;
}

export type SyncDeps = { store: PlanStore; calendar: Calendar; clock: Clock; hash: Hash };

export const shortHash = (hash: Hash) => (text: string): string => hash.sha1(text).slice(0, 12);

/** Events of every calendar from today 00:00 for `days` days; never throws. */
export function readCalendarEvents(calendar: Calendar, days: number): { ok: boolean; days: number; events: CalendarEvent[]; error?: string } {
  const result = calendar.read(days);
  return {
    ok: result.ok === true,
    days,
    events: (result.events as CalendarEvent[] | undefined) ?? [],
    ...(result.ok === true ? {} : { error: String(result.error) })
  };
}

const PREVIEW_DAYS = 400;

/** An empty schedule: which managed events a sync would remove. The calendar is only read. */
function previewRemoval(deps: SyncDeps, calendar: string): Record<string, unknown> {
  const { ok, events, error } = readCalendarEvents(deps.calendar, PREVIEW_DAYS);
  if (!ok) return { ok, calendar, error: `the plan has no event to write and the calendar cannot be read; nothing was changed: ${error}` };
  const managed = events.filter((event) => event.fromPlan && event.calendar === calendar).map(({ title }) => title);
  const note = `The plan has no event to write. Nothing was removed; wouldRemove lists the managed events of the next ${PREVIEW_DAYS} days, which the user can delete in the calendar by hand.`;
  return { ok, calendar, preview: true, wouldRemove: [...new Set(managed)], note };
}

/** Writes masterplan.md items into the calendar named in its front matter; touches only events tagged rheingold:<id>. */
export function syncPlanCalendar(deps: SyncDeps): Record<string, unknown> {
  const text = deps.store.read();
  if (text === undefined) return { ok: false, error: "masterplan.md is missing" };
  const calendar = planCalendar(text);
  if (!calendar) return { ok: false, error: "masterplan.md front matter has no `calendar:` line" };
  const problems = checkSchedule(text).map(({ line, row, reason }) => ({ line, row, reason }));
  if (problems.length) {
    return { ok: false, error: "masterplan.md is not sound: nothing was written to the calendar or to the file. Tell the user these lines; when they are put right, call plan_calendar_sync again.", problems };
  }
  const window = syncWindow(deps.clock.now());
  const all = planCalendarItems(text, deps.clock.now(), shortHash(deps.hash));
  const items = all.filter(({ date }) => date >= window.from && date <= window.to);
  const line = (item: CalendarItem) => `${item.date} ${item.title}`;
  // Rows too far away are neither made nor removed now; they are named so nobody misses them.
  const outside = all.length > items.length ? { outside: all.filter((item) => !items.includes(item)).map(line) } : {};
  const view = refreshPlanView(deps.store, deps.clock.now());
  if (!items.length) return { view, ...previewRemoval(deps, calendar), items: [], ...outside };
  return {
    view, ...deps.calendar.sync(calendar, JSON.stringify({ items, window })), items: items.map(line), ...outside };
}
