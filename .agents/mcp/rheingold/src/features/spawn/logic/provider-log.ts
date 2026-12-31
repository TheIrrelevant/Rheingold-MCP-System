/*
 * ---metadata---
 * type: app-source
 * @description: Per-provider spawn log (ADR 0018 point 6), pure: one JSON line per run in .agents/logs/spawn/<provider>/YYYY-MM.jsonl (time, host, parent session, persona, family, model, route, task first 80 chars, tokens, duration, status, reason, estimatedUsd, chargedUsd), the spawn_log filter (provider, persona, status, reason, date range, newest first) and the month's charged sum for a route cap.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi and the Free family removed (PIR-01)
 */


/** `none`: refused before a provider was picked. `pi`: removed on 2026-12-31, its old runs stay readable. */
export const LOG_PROVIDERS = ["claude", "codex", "google", "none", "pi", "cursor"] as const;
export type LogProvider = (typeof LOG_PROVIDERS)[number];

export interface ProviderLogEntry {
  /** ISO time, UTC. */
  time: string;
  host: string;
  parentSession?: string;
  persona: string;
  /** Provider run id; resume finds the child's persona and model by it. */
  runId?: string;
  /** The permission mode of the run, "agent" or "plan" (REL-02 AC3); absent on older lines and on runs that never started. */
  mode?: string;
  /** True on the run that started the child; only this line proves its mode (REL-02b review 1 F1). */
  first?: boolean;
  family?: string;
  /** The model that ran, as the CLI reported it. */
  model: string;
  /** The catalog id that was asked for; a resume after a restart uses it, never a release id (REL-03 AC1). */
  requested?: string;
  route?: string;
  provider: string;
  /** The gate engine's task the caller named (GAT-07); a resume has the one of its child. Never guessed. */
  taskId?: string;
  /** First 80 characters of the task, no file contents. */
  task: string;
  /** As the CLI reported it: of the run, or of the whole session (SESSION_TOTALS in task-spend.ts). */
  tokens?: number;
  durationMs?: number;
  status: string;
  reason?: string;
  /** List-price estimate on a subscription; logged only, never stops anything. */
  estimatedUsd?: number;
  /** Real charge, only on a paid route; counts toward the route's cap. */
  chargedUsd?: number;
}

export const TASK_MAX = 80;

export function isLogProvider(value: string): value is LogProvider {
  return (LOG_PROVIDERS as readonly string[]).includes(value);
}

/** "YYYY-MM" of a date, UTC. */
export function monthKey(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/** One JSON line; the task is cut to TASK_MAX characters and flattened. */
export function toLine(entry: ProviderLogEntry): string {
  const task = entry.task.replace(/\s+/g, " ").trim().slice(0, TASK_MAX);
  const clean = Object.fromEntries(Object.entries({ ...entry, task }).filter(([, v]) => v !== undefined));
  return `${JSON.stringify(clean)}\n`;
}

/** Entries of a log file; broken lines are skipped. */
export function parseLines(text: string | undefined): ProviderLogEntry[] {
  const out: ProviderLogEntry[] = [];
  for (const line of (text ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as ProviderLogEntry;
      if (value && typeof value.time === "string" && typeof value.provider === "string") out.push(value);
    } catch {
      // A torn line from a crash: skip it.
    }
  }
  return out;
}

/** Month keys from `from` to `to` inclusive ("YYYY-MM-DD" or "YYYY-MM"), at most 24. */
export function monthsBetween(from: string, to: string): string[] {
  const [fy, fm] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  const out: string[] = [];
  let y = fy;
  let m = fm;
  while ((y < ty || (y === ty && m <= tm)) && out.length < 24) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export interface LogFilter {
  provider?: string;
  persona?: string;
  status?: string;
  reason?: string;
  /** "YYYY-MM-DD", inclusive. */
  from?: string;
  /** "YYYY-MM-DD", inclusive. */
  to?: string;
  limit?: number;
}

export const LIMIT_DEFAULT = 50;
export const LIMIT_MAX = 500;

/** Entries matching the filter, newest first, at most `limit`. */
export function filterEntries(entries: ProviderLogEntry[], filter: LogFilter): ProviderLogEntry[] {
  const limit = Math.min(Math.max(1, filter.limit ?? LIMIT_DEFAULT), LIMIT_MAX);
  return entries
    .filter((e) => !filter.provider || e.provider === filter.provider)
    .filter((e) => !filter.persona || e.persona === filter.persona)
    .filter((e) => !filter.status || e.status === filter.status)
    .filter((e) => !filter.reason || e.reason === filter.reason)
    .filter((e) => !filter.from || e.time.slice(0, 10) >= filter.from)
    .filter((e) => !filter.to || e.time.slice(0, 10) <= filter.to)
    .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0))
    .slice(0, limit);
}

/** Sum of chargedUsd on one route in a month's entries (the cap check, ADR 0018 point 6). */
export function monthCharged(entries: ProviderLogEntry[], route: string): number {
  return entries.filter((e) => (e.route ?? e.provider) === route).reduce((sum, e) => sum + (e.chargedUsd ?? 0), 0);
}

/**
 * spawn_log: entries from the providers' month files between `from` and `to` (default: this month),
 * filtered, newest first. `read` returns one month file of one provider.
 */
export function queryLog(read: (provider: string, month: string) => string | undefined, filter: LogFilter, now: Date): ProviderLogEntry[] {
  const today = now.toISOString().slice(0, 10);
  const from = filter.from ?? `${today.slice(0, 7)}-01`;
  const to = filter.to ?? today;
  const providers = filter.provider ? [filter.provider] : [...LOG_PROVIDERS];
  const entries = providers.flatMap((p) => monthsBetween(from, to).flatMap((m) => parseLines(read(p, m))));
  return filterEntries(entries, { ...filter, from, to });
}
