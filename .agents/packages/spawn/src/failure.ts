/*
 * ---metadata---
 * type: app-source
 * @description: Failure classes of a child run (ADR 0018 point 5): maps a CLI's error output to one reason class with the raw text and the reset time when the CLI gives one. agy is read from its structured AGY_ERROR stderr line first (status, retryable), then exit code and wording; codex and claude from their recorded wording (SMF-01). Unmatched text stays "unknown" with the raw text; never guesses another class.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */

export type ReasonClass =
  | "login-missing"
  | "subscription-ended"
  | "quota-reached"
  | "rate-limited"
  | "model-unavailable"
  | "cap-reached"
  | "hooks-not-fired"
  | "timeout"
  | "unknown";

export interface Failure {
  reason: ReasonClass;
  /** The CLI's own words, trimmed to RAW_MAX characters. */
  raw: string;
  /** Reset time as the CLI wrote it (e.g. "2026-12-24T10:03:18Z", "3:05 PM"). */
  resetAt?: string;
  /** The CLI's retryable flag, when it reports one (agy). */
  retryable?: boolean;
}

export interface FailureInput {
  /** Error text from the CLI's result (JSON error field, stream errorMessage, final message). */
  text?: string;
  /** Tail of the CLI's stderr. */
  stderr?: string;
  /** Exit code; null when killed. */
  code?: number | null;
  /** Set by the runner when it stopped the child (timeout, start failure). */
  killed?: string;
}

export const RAW_MAX = 500;

/** The structured error line agy >= 1.x prints on stderr in print mode. */
export interface AgyError {
  short_error?: string;
  status?: string;
  retryable?: boolean;
  reason?: string;
}

/** The last `AGY_ERROR: {...}` line of a stderr tail, parsed; undefined when absent or not JSON. */
export function parseAgyError(stderr: string | undefined): AgyError | undefined {
  const lines = (stderr ?? "").split("\n").filter((line) => line.startsWith("AGY_ERROR: "));
  const last = lines.at(-1);
  if (!last) return undefined;
  try {
    const value = JSON.parse(last.slice("AGY_ERROR: ".length)) as unknown;
    return value && typeof value === "object" ? (value as AgyError) : undefined;
  } catch {
    return undefined;
  }
}

/** Ordered wording rules; the first match wins (recorded texts, SMF-01 step file 1c). */
const WORDING: Array<[ReasonClass, RegExp]> = [
  ["login-missing", /not logged in|not logged into antigravity|not_logged_in|please sign in again|invalid chatgpt access token/i],
  ["quota-reached", /hit your usage limit|usage limit reached|your included usage is exhausted|quota reached|quota_exceeded|quota exhausted|usage_limit_reached/i],
  ["subscription-ended", /to use codex with your chatgpt plan/i],
  ["model-unavailable", /invalid model (name|selection)|not recognized as a known model|model not found|unknown model|conflicts with --effort/i],
  ["rate-limited", /rate.?limit|request rejected \(429\)|overloaded_error|server overloaded|server_overloaded|exceeded retry limit/i],
  ["timeout", /timeout after|print timeout|timed out|deadline exceeded/i]
];

/** agy canonical status -> class; RESOURCE_EXHAUSTED splits on retryable (transient = rate limit). */
function fromAgy(error: AgyError): ReasonClass | undefined {
  switch (error.status) {
    case "DEADLINE_EXCEEDED":
      return "timeout";
    case "UNAUTHENTICATED":
      return "login-missing";
    case "RESOURCE_EXHAUSTED":
      return error.retryable ? "rate-limited" : "quota-reached";
    default:
      return undefined;
  }
}

const RESET: RegExp[] = [/try again at ([^.\n]+)/i, /resets at ([^.\n,)]+)/i, /resets? (?:on |in )?([0-9][^.\n,)]*)/i];

/** The reset time the text names, as written; undefined when none. */
export function resetOf(text: string): string | undefined {
  for (const pattern of RESET) {
    const hit = pattern.exec(text)?.[1]?.trim();
    if (hit) return hit;
  }
  return undefined;
}

function trimRaw(text: string): string {
  const clean = text.replace(/\s+\n/g, "\n").trim();
  return clean.length > RAW_MAX ? `${clean.slice(0, RAW_MAX - 3)}...` : clean;
}

/**
 * One reason class for a failed run. `provider` is the provider id (claude, codex, google).
 * Order: runner stop, agy structured line, wording in text then stderr, else unknown.
 */
export function classify(provider: string, input: FailureInput): Failure {
  const agy = provider === "google" ? parseAgyError(input.stderr) : undefined;
  const text = [input.text, agy?.short_error, input.stderr].filter((part): part is string => Boolean(part?.trim())).join("\n");
  const raw = trimRaw(input.text?.trim() || agy?.short_error || input.killed || input.stderr || `exit ${input.code ?? "unknown"}`);
  const base = (reason: ReasonClass): Failure => {
    const out: Failure = { reason, raw };
    const resetAt = resetOf(text);
    if (resetAt) out.resetAt = resetAt;
    if (agy?.retryable !== undefined) out.retryable = agy.retryable;
    return out;
  };
  if (input.killed && /^timeout/.test(input.killed)) return base("timeout");
  const structured = agy ? fromAgy(agy) : undefined;
  if (structured) return base(structured);
  for (const [reason, pattern] of WORDING) if (pattern.test(text)) return base(reason);
  return base("unknown");
}
