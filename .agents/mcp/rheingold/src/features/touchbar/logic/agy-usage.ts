/*
 * ---metadata---
 * type: app-source
 * @description: agy usage snapshot (Touchbar ADR 0010 section 3), pure: turns `agy usage --json` output into the whitelisted snapshot the Touchbar app reads (groups by bucket id prefix, windows in minutes, used percent, reset in epoch ms, 5-hour before weekly) and the refresh throttle.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-10
 * last-model: claude-opus-5-5
 * last-change: create (agy host step 05)
 */

/** At most one `agy usage` run per this many ms. */
export const AGY_USAGE_EVERY_MS = 120_000;

export interface AgyUsageWindow {
  minutes: number;
  usedPercent: number;
  /** Epoch ms, null when agy gives no reset time (bucket full). */
  resetsAt: number | null;
}

export interface AgyUsageGroup {
  /** Bucket id prefix: "gemini" or "3p" (Claude and GPT). */
  id: string;
  name: string;
  windows: AgyUsageWindow[];
}

export interface AgyUsageSnapshot {
  v: 1;
  at: number;
  groups: AgyUsageGroup[];
}

const MINUTES: Record<string, number> = { "5h": 300, weekly: 10080 };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function window(raw: unknown): AgyUsageWindow | undefined {
  if (!isObject(raw)) return undefined;
  const minutes = typeof raw.window === "string" ? MINUTES[raw.window] : undefined;
  const left = raw.remaining_fraction;
  if (minutes === undefined || typeof left !== "number" || !Number.isFinite(left)) return undefined;
  const used = Math.round((1 - Math.min(1, Math.max(0, left))) * 1000) / 10;
  const reset = typeof raw.reset_time === "string" ? Date.parse(raw.reset_time) : Number.NaN;
  return { minutes, usedPercent: used, resetsAt: Number.isNaN(reset) ? null : reset };
}

function group(raw: unknown): AgyUsageGroup | undefined {
  if (!isObject(raw) || typeof raw.name !== "string" || !Array.isArray(raw.buckets)) return undefined;
  const firstId = raw.buckets.map((b) => (isObject(b) && typeof b.id === "string" ? b.id : "")).find((id) => id !== "");
  const windows = raw.buckets.map(window).filter((w): w is AgyUsageWindow => w !== undefined).sort((a, b) => a.minutes - b.minutes);
  if (!firstId || windows.length === 0) return undefined;
  return { id: firstId.split("-")[0] ?? firstId, name: raw.name, windows };
}

/** The snapshot for one `agy usage --json` output, or undefined when it is not a successful usage result. */
export function agyUsageSnapshot(text: string, now: number): AgyUsageSnapshot | undefined {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(root) || root.status !== "SUCCESS" || !isObject(root.command) || !isObject(root.command.data)) return undefined;
  const raw = root.command.data.groups;
  if (!Array.isArray(raw)) return undefined;
  const groups = raw.map(group).filter((g): g is AgyUsageGroup => g !== undefined);
  return groups.length === 0 ? undefined : { v: 1, at: now, groups };
}

/** True when the last claim (epoch ms) is older than the throttle, or there is none. */
export function agyUsageDue(lastClaim: number | undefined, now: number): boolean {
  return lastClaim === undefined || now - lastClaim >= AGY_USAGE_EVERY_MS;
}
