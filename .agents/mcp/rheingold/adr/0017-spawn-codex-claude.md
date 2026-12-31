---
type: adr
description: spawn_agent supports several command line agents behind one provider contract; every child run is logged; direct shell spawns are sent to spawn_agent.
date: 2026-12-12
owner: maintainer
---

# ADR 0017: Several spawn providers, every run logged

## Context

`spawn_agent` knew one program for child agents. A child started from a shell runs outside of it: no log line, no budget check, no persona.

## Decision

1. **Providers.** `@rheingold/spawn` has one adapter per program behind the `Provider` contract. Each starts a child without a terminal, reads its structured output and resumes it by its session id. Plan mode only reads.
2. **Routing.** The prefix of the model id picks the provider; the schema of `spawn_agent` does not change.
3. **Billing.** A child uses the login of its program. API keys are dropped from its environment, so a program cannot switch to billing by key unnoticed. A list price a program reports is an estimate and never counts as a charge.
4. **Budget.** Where a program has a readable usage snapshot, a child passes the same check as a sub-agent of the host.
5. **Logging.** Every `spawn_agent` and `spawn_resume` run is logged with persona, model, tokens, duration and status.
6. **No side path.** A hook rule denies shell commands that start an agent directly and points to `spawn_agent`.

## Consequences

- One logged path for every child, from every host.
- Each program is one more interface to keep in step; contract tests run on recorded output.

## Alternatives

- **Log shell spawns instead of denying them:** such a child has no parent, persona or task, the log would be partial. Rejected.
- **Only the sub-agents of the host:** works on one host only. Rejected.
