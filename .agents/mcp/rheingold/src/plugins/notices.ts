/*
 * ---metadata---
 * type: app-source
 * @description: Visible degraded state (ADR 0022 decision 1, audit H10): withNotices gives an engine a Log that collects every failure that names its source and puts them on the outcome of the event (Outcome.failed). hook.ts prints them once and hosts/reply.ts shows them where the host can. Work stays open (ADR 0005); the silence of a failed rule no longer looks like a pass.
 * @layer: entry
 * @depends: hosts/engine.ts (type), kernel/notice.ts, kernel/ports.ts, kernel/types.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: passes the phase of a batch on (REL-04b)
 */
import type { Phase } from "../hosts/index.ts";
import { onePerSource, type Failure, type Log, type Outcome, type Payload } from "../kernel/index.ts";

export function withNotices(log: Log, build: (log: Log) => (payload: Payload, phase?: Phase) => Outcome): (payload: Payload, phase?: Phase) => Outcome {
  let failed: Failure[] = [];
  const run = build({
    error: (message, source) => {
      if (source === undefined) log.error(message);
      else failed.push({ source, message });
    }
  });
  // A rule that could not be built is missing on every event of this engine.
  const missing = failed;
  return (payload, phase) => {
    failed = [...missing];
    const outcome = run(payload, phase);
    return failed.length === 0 ? outcome : { ...outcome, failed: onePerSource(failed) };
  };
}
