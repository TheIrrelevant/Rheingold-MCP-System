/*
 * ---metadata---
 * type: app-source
 * @description: Spawn budget rules: parse the Claude usage snapshot (weekly and 5-hour percent, freshness), the Claude spawn block, the charge cell and the stop file (a charged run stops spawning until the user deletes the file). Pure; now and the stores are handed in.
 * @layer: business
 * @depends: features/spawn/logic/ports.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi and the Free family removed (PIR-01)
 */
import type { SpawnStopStore } from "./ports.ts";

/** Spawns stop at this weekly percent; work goes to spawn_agent on another family instead. */
export const WEEKLY_LIMIT = 90;
/** A snapshot older than this is unreadable: the statusline is not running. */
export const MAX_AGE_SECONDS = 600;
/** A snapshot dated further ahead than this is not trusted: its age is unknown. */
export const MAX_SKEW_SECONDS = 60;

export interface Usage {
  weekly?: number;
  fiveHour?: number;
  weeklyResetsAt?: number;
  ageSeconds?: number;
  fresh: boolean;
}

function num(value: unknown): number | undefined {
  // Number("") is 0: a blank text is no number, not an empty budget (REL-03 review 1 F4).
  const n = typeof value === "string" ? (value.trim() ? Number(value) : undefined) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

/** Parses the snapshot the statusline writes: {"at": <epoch s>, "rate_limits": {...}}; `now` in epoch seconds. */
export function parseUsage(text: string | undefined, now: number): Usage {
  if (text === undefined) {
    return { fresh: false };
  }
  try {
    const data = JSON.parse(text);
    const limits = data.rate_limits ?? {};
    const at = num(data.at);
    const ageSeconds = at === undefined ? undefined : Math.max(0, Math.round(now - at));
    const percent = num(limits.seven_day?.used_percentage);
    const weekly = percent !== undefined && percent >= 0 ? percent : undefined;
    const ahead = at !== undefined && at - now > MAX_SKEW_SECONDS;
    return {
      weekly,
      fiveHour: num(limits.five_hour?.used_percentage),
      weeklyResetsAt: num(limits.seven_day?.resets_at),
      ageSeconds,
      fresh: !ahead && ageSeconds !== undefined && ageSeconds <= MAX_AGE_SECONDS && weekly !== undefined
    };
  } catch {
    return { fresh: false };
  }
}

/** Weekly percent as a log cell: "34%" or "n/a". */
export function weeklyCell(usage: Usage): string {
  return usage.fresh && usage.weekly !== undefined ? `${Math.round(usage.weekly)}%` : "n/a";
}

/** The user and the knowledge folder the spawn texts name (from Config). */
export interface SpawnNames {
  userName: string;
  knowledge: string;
}

/** Why a Claude spawn must not start now, or undefined when it may. */
export function claudeSpawnBlock(usage: Usage, names: SpawnNames): string | undefined {
  const rest = `or wait, or ask ${names.userName}.`;
  if (!usage.fresh) {
    return `Claude usage is unreadable (no fresh ~/.claude/usage-snapshot.json; the statusline writes it every 60 s). No-extra-cost rule: do not spawn a Claude sub-agent; use spawn_agent with Codex (model gpt) or Gemini (model gemini); ${rest}`;
  }
  if ((usage.weekly ?? 0) >= WEEKLY_LIMIT) {
    return `Claude weekly usage is ${Math.round(usage.weekly ?? 0)}% (limit ${WEEKLY_LIMIT}%). Route the work to spawn_agent with Codex (model gpt) or Gemini (model gemini); ${rest}`;
  }
  return undefined;
}

/** The refusal of a Claude run in the shape of a failed run: its reason, the block text with the retry condition, the reset (REL-03 AC3). */
export function claudeRefusal(usage: Usage, names: SpawnNames): { reason: "budget-reached" | "usage-unreadable"; raw: string; resetAt?: string } | undefined {
  const block = claudeSpawnBlock(usage, names);
  if (!block) return undefined;
  if (!usage.fresh) {
    return { reason: "usage-unreadable", raw: `Spawn budget: ${block} Nothing was started. Retry when the snapshot is at most ${MAX_AGE_SECONDS / 60} minutes old.` };
  }
  const reset = new Date((usage.weeklyResetsAt ?? NaN) * 1000);
  const resetAt = Number.isNaN(reset.getTime()) ? undefined : reset.toISOString();
  return { reason: "budget-reached", raw: `Spawn budget: ${block} Nothing was started. Retry after the weekly reset${resetAt ? ` (${resetAt})` : ""}, not before.`, ...(resetAt ? { resetAt } : {}) };
}

/** "charged 0c", "charged 12.5c" or "charged n/a" for the log. */
export function chargeCell(cents: number | undefined): string {
  return cents === undefined ? "charged n/a" : `charged ${Math.round(cents * 10) / 10}c`;
}

const stopHead = (user: string): string => [
  "---",
  "type: alert",
  `description: Cursor spawns are stopped because a run was billed beyond the pool. ${user} reviews, then deletes this file to resume.`,
  "---",
  "",
  "# Cursor spawns stopped",
  "",
  `No-extra-cost rule (${user}, 2026-10-29). Check the run in Cursor's usage page and in spawn-log.md, then delete this file.`,
  "",
  ""
].join("\n");

/** Writes the stop file when a run was charged. Returns true when it stopped spawning. */
export function recordCharge(stop: SpawnStopStore, cents: number | undefined, what: string, at: Date, user: string): boolean {
  if (cents === undefined || cents <= 0) {
    return false;
  }
  const entry = `- ${at.toISOString()}: ${what} was charged ${chargeCell(cents).replace("charged ", "")}.\n`;
  stop.write((stop.exists() ? (stop.read() ?? "") : stopHead(user)) + entry);
  return true;
}

/** Throws while the stop file exists. */
export function assertNotStopped(stop: SpawnStopStore, user: string): void {
  if (stop.exists()) {
    throw new Error(`Cursor spawns are stopped: a run was charged (${stop.path}). Tell ${user}; only ${user} deletes that file.`);
  }
}
