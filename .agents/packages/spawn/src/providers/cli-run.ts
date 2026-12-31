/*
 * ---metadata---
 * type: app-source
 * @description: Shared runner for CLI child agents (Codex, Claude, agy): starts the binary in the workspace with a child env (API keys dropped so a CLI cannot fall back to API billing, RHEINGOLD_CHILD set), feeds stdout line by line, keeps the stderr tail for the failure classes, ends its own child on timeout (SIGTERM, then SIGKILL) and settles once within a bounded grace, also with held pipes.
 * @layer: infra
 * @depends: node:child_process, ADR 0017 (rheingold)
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: bounded settle, SIGKILL after a grace, cleanup result, stop for the line callback (REL-01 AC1)
 */
import { spawn } from "node:child_process";

/** Keys that would switch Codex or Claude from a subscription to API billing (ADR 0017, rule 3). */
export const API_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"];

export function subscriptionEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, RHEINGOLD_CHILD: "1" };
  for (const key of API_KEYS) delete out[key];
  return out;
}

/** Bytes of stderr kept per run: enough for the CLI's last error lines (SMF-01 gap 1). */
export const STDERR_MAX = 4096;

/** `prev + chunk`, cut to the last `max` characters. */
export function keepTail(prev: string, chunk: string, max = STDERR_MAX): string {
  const next = prev + chunk;
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Wait after SIGTERM, after SIGKILL, and for open pipes after a normal exit (REL-01). */
export const GRACE_MS = 10_000;

/** How a run ended when it did not simply exit and close its pipes. */
export type Cleanup = "terminated" | "forced" | "pipes-held" | "unconfirmed";

const CLEANUP_NOTE: Record<Cleanup, string> = {
  terminated: "",
  forced: "; the child ignored SIGTERM and was ended with SIGKILL",
  "pipes-held": "; the child ended but another process still holds its output",
  unconfirmed: "; the child did not confirm its end"
};

export interface CliRun {
  /** Set when the run was stopped (timeout, start failure, the caller's `stop`), with a note on an unclean end. */
  killed?: string;
  /** Exit code; null when a signal ended the child or its end was not confirmed. */
  code: number | null;
  durationMs: number;
  /** Last STDERR_MAX characters of stderr. */
  stderr: string;
  /** Absent on a clean exit. */
  cleanup?: Cleanup;
}

/** Gets each non-empty stdout line; `stop` ends the child with a reason. */
export type OnLine = (line: string, stop: (reason: string) => void) => void;

/**
 * Runs `bin args` in `cwd`; `env` defaults to the subscription child env.
 * Settles exactly once, at the latest `timeoutMs + 2 * graceMs` after the start, even when the child
 * ignores signals or a grandchild keeps the pipes open. Signals go only to the child it started.
 */
export function runCli(bin: string, args: string[], cwd: string, timeoutMs: number, onLine: OnLine, env: NodeJS.ProcessEnv = subscriptionEnv(), graceMs = GRACE_MS): Promise<CliRun> {
  return new Promise((done) => {
    const started = Date.now();
    let buffer = "";
    let killed: string | undefined;
    let stderr = "";
    let forced = false;
    let exited: { code: number | null } | undefined;
    let settled = false;
    let grace: NodeJS.Timeout | undefined;
    const child = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });

    const settle = (closed: boolean) => {
      if (settled) return;
      if (buffer.trim()) onLine(buffer, stop);
      settled = true;
      clearTimeout(deadline);
      clearTimeout(hardLimit);
      clearTimeout(grace);
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      let cleanup: Cleanup | undefined;
      if (!closed) cleanup = exited ? "pipes-held" : "unconfirmed";
      else if (killed && child.pid !== undefined) cleanup = forced ? "forced" : "terminated";
      const reason = killed && cleanup ? killed + CLEANUP_NOTE[cleanup] : killed;
      done({ killed: reason, code: exited?.code ?? null, durationMs: Date.now() - started, stderr, cleanup });
    };

    const stop = (reason: string) => {
      if (killed || settled) return;
      killed = reason;
      if (exited) return;
      child.kill();
      grace = setTimeout(() => {
        forced = true;
        child.kill("SIGKILL");
        grace = setTimeout(() => settle(false), graceMs);
      }, graceMs);
    };

    const deadline = setTimeout(() => stop(`timeout after ${timeoutMs} ms`), timeoutMs);
    // The promised bound: no later event (a late exit re-arms the grace) can move it.
    const hardLimit = setTimeout(() => settle(false), timeoutMs + 2 * graceMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (settled) return;
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) onLine(line, stop);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = keepTail(stderr, chunk);
    });
    child.on("error", (error) => {
      if (child.pid !== undefined) return stop(`${bin} failed: ${error.message}`);
      killed ??= `${bin} did not start: ${error.message}`;
      settle(true);
    });
    child.on("exit", (code) => {
      exited = { code };
      clearTimeout(deadline);
      clearTimeout(grace);
      if (!settled) grace = setTimeout(() => settle(false), graceMs);
    });
    child.on("close", () => settle(true));
  });
}
