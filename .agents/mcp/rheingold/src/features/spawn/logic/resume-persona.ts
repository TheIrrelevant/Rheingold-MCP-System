/*
 * ---metadata---
 * type: app-source
 * @description: Persona and model of a resumed child (SWP-04 deviation 1, spawn-agy-fixes F5), pure: a spawn_resume run is logged with the persona of the child it continues, found in the provider logs as the oldest line whose runId belongs to that agent and whose persona is not "resume"; when none is found (log older than the search window or missing) it stays "resume". G8 matches a review run by persona, so a resumed code-reviewer run must carry code-reviewer. The model of the child's first logged run is the model a resume without a model and without a spawner record continues on (after an MCP restart), so a logged child no longer falls to the default route.
 * @layer: business
 * @depends: features/spawn/logic/provider-log.ts, features/spawn/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a run id that is no text (GAT-07b)
 */
import type { ChildOrigin, ProviderLogStore } from "./ports.ts";
import { LOG_PROVIDERS, monthsBetween, parseLines, type ProviderLogEntry } from "./provider-log.ts";

export const RESUME = "resume";
/** How far back the first spawn of a resumed child is searched. */
export const SEARCH_DAYS = 62;

function searchMonths(now: Date): string[] {
  const from = new Date(now.getTime() - SEARCH_DAYS * 86_400_000).toISOString().slice(0, 10);
  return monthsBetween(from, now.toISOString().slice(0, 10));
}

/** A line can hold anything: a run id that is no text belongs to nobody (GAT-07a review 2 F6). */
const isRunOf = (e: ProviderLogEntry, agentId: string): boolean => typeof e.runId === "string" && e.runId.startsWith(`${agentId}@`);

/** Every line of every log there is, however old: a count for a task has no window (GAT-07 review 1 F1, F2). */
export function allLines(store: ProviderLogStore, now: Date): ProviderLogEntry[] {
  return LOG_PROVIDERS.flatMap((p) => (store.months?.(p) ?? searchMonths(now)).flatMap((m) => parseLines(store.read(p, m))));
}

/** The agent's lines in the search window, oldest first. No entry limit: a busy month cannot hide the first spawn. */
function ownLines(store: ProviderLogStore, agentId: string, now: Date) {
  const months = searchMonths(now);
  return LOG_PROVIDERS.flatMap((p) => months.flatMap((m) => parseLines(store.read(p, m))))
    .filter((e) => isRunOf(e, agentId))
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

/** The origin a start line proves; an unknown mode proves nothing. */
function startOf(line: ProviderLogEntry): ChildOrigin {
  const mode = line.mode === "agent" || line.mode === "plan" ? line.mode : undefined;
  return { persona: line.persona, provider: line.provider, ...(mode ? { mode } : {}), ...(line.task ? { task: line.task } : {}) };
}

/** A stored model id; blank, "n/a" and anything but text name none (REL-03 review 2 F7). */
function modelText(value: unknown): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text && text !== "n/a" ? text : undefined;
}

/** The model a line names: the catalog id that was asked for, on older lines the one that ran. */
const modelOf = (line: ProviderLogEntry): string | undefined => modelText(line.requested) ?? modelText(line.model);

/**
 * Persona, provider, mode and task of the child's first run, all from one line (REL-02 AC3); undefined when none is logged.
 * The line marked `first` wins. Without it (older logs, or the start is outside the window) the oldest line still names
 * the persona, but its mode and task prove nothing, because it may be a follow-up: the child then resumes read-only.
 * Two starts under one id that disagree, also on the model, identify nobody (review 2 F7, REL-03 review 1 F3).
 */
export function resumedOrigin(store: ProviderLogStore | undefined, agentId: string, now: Date): ChildOrigin | undefined {
  // Providers answer "unknown" for a run that never got an id; many logged runs share it, so it names no child.
  if (!store || !agentId || agentId === "unknown") return undefined;
  const named = ownLines(store, agentId, now).filter((e) => e.persona && e.persona !== RESUME);
  const starts = named.filter((e) => e.first === true);
  if (starts.length === 0) return named[0] && { persona: named[0].persona, provider: named[0].provider };
  const key = (e: ProviderLogEntry) => JSON.stringify([startOf(e), modelOf(e)]);
  return starts.every((e) => key(e) === key(starts[0])) ? startOf(starts[0]) : undefined;
}

/** The task the child was started for, however long ago; undefined when its start names none, or two starts under one id disagree. */
export function resumedTask(store: ProviderLogStore | undefined, agentId: string, now: Date): string | undefined {
  if (!store || !agentId || agentId === "unknown") return undefined;
  const starts = allLines(store, now).filter((e) => e.first === true && isRunOf(e, agentId));
  const { taskId } = starts[0] ?? {};
  return typeof taskId === "string" && starts.every((e) => e.taskId === taskId) ? taskId : undefined;
}

export function resumedPersona(store: ProviderLogStore | undefined, agentId: string, now: Date): string {
  return resumedOrigin(store, agentId, now)?.persona ?? RESUME;
}

/**
 * The model a resume continues on after a restart, as the spawner's record would: the last one asked for in the child's
 * own lines, so an explicit change lasts (REL-03 review 1 F2). Own lines carry the origin's persona and provider and do
 * not come before its start (review 2 F8). Older lines name no request: then the start's model, without a marked start
 * the first own one. Undefined when they name no model.
 */
export function resumedModel(store: ProviderLogStore | undefined, agentId: string, now: Date): string | undefined {
  const origin = resumedOrigin(store, agentId, now);
  if (!store || !origin) return undefined;
  const lines = ownLines(store, agentId, now);
  const start = lines.findIndex((e) => e.first === true);
  const own = lines.slice(Math.max(start, 0)).filter((e) => e.persona === origin.persona && e.provider === origin.provider);
  const asked = own.map((e) => modelText(e.requested)).filter(Boolean).at(-1);
  return asked ?? (start >= 0 ? modelOf(lines[start]) : own.map(modelOf).find(Boolean));
}
