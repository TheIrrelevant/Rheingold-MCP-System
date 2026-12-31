/*
 * ---metadata---
 * type: app-source
 * @description: Plan queries: the plan payload for persona_select (recurring work due today, what the check of the plan found, generated views refreshed first unless the calendar is off) and the view refresh use case, which leaves a plan that is not sound alone. Pure over PlanStore.
 * @layer: business
 * @depends: features/plan/logic/{ports,constants,recurring,view,check}.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: the plan is checked before its views are written (REL-09)
 */
import { checkSchedule, tellProblem, type PlanProblem } from "./check.ts";
import { PLAN_FILE } from "./constants.ts";
import type { PlanStore } from "./ports.ts";
import { recurringDue, type RecurringDue } from "./recurring.ts";
import { applyViews } from "./view.ts";

export interface PlanPayload {
  file: string;
  exists: boolean;
  /** Recurring items due today; show these first, before the Now items. */
  recurring: RecurringDue;
  text: string;
}

/** What the parser passes over in silence; rows it reports itself are left out. */
const unseen = (text: string): PlanProblem[] => checkSchedule(text).filter(({ kind }) => kind === "plan");

/** Rewrites the generated blocks of masterplan.md for `today`; false when the file or the markers are missing, or when a refresh could take rows of the user with it. */
export function refreshPlanView(store: PlanStore, today: Date): boolean {
  const text = store.read();
  if (text === undefined || unseen(text).length) return false;
  const next = applyViews(text, today);
  if (next.text !== text) store.write(next.text);
  return next.found;
}

/** The workspace plan as the user wrote it; a note when the file is missing. */
export function readPlan(store: PlanStore, date: Date, refreshViews: boolean, userName: string): PlanPayload {
  if (store.read() === undefined) {
    const text = `masterplan.md is missing. Tell ${userName}; do not invent a plan.`;
    return { file: PLAN_FILE, exists: false, recurring: recurringDue("", date), text };
  }
  if (refreshViews) refreshPlanView(store, date);
  const text = store.read() ?? "";
  const recurring = recurringDue(text, date);
  return { file: PLAN_FILE, exists: true, recurring: { ...recurring, invalid: [...unseen(text).map(tellProblem), ...recurring.invalid] }, text };
}
