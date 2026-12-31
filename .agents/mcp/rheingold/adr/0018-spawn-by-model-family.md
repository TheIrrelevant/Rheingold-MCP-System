---
type: adr
description: Child agents by model family with one route per family; logs per provider; a failed run returns its reason and never moves to another model; no default route.
date: 2026-12-19
owner: maintainer
supersedes-in-part: 0017 (routing by prefix and the single log)
---

# ADR 0018: Spawn by model family, logs per provider, fail with reasons

## Context

A persona needs a kind of model, not a program. Which program reaches a model can change, and a run that fails has to say why instead of ending as a status word.

## Decision

1. **The model names its family.** `claude/<alias>`, `gpt/<model>` (alias `codex/`) or `gemini/<model>`. Personas and tasks name the family, never the program.
2. **One route per family**, one line each in the route table of the workspace: `claude`, `codex` or `google`. A family whose route is not built fails as "not built". Without the table the built-in routes count.
3. **The user switches a route with one sentence** that names the family and the route. The hook rejects every other edit of the table, never takes one from a child, and logs the switch. A line can carry a monthly cap.
4. **Fail with reasons, never switch.** A run that cannot start or stops returns `failed` with the provider, a reason class (`login-missing`, `subscription-ended`, `quota-reached`, `rate-limited`, `model-unavailable`, `cap-reached`, `hooks-not-fired`, `timeout`, `unknown`), the raw text and the reset time when there is one. It never tries another model.
5. **Logs per provider.** One JSON line per run in `.agents/logs/spawn/<provider>/YYYY-MM.jsonl`, without file contents, read with `spawn_log`.
6. **Hooks enforce the protocol.** Shell spawns are denied, agents never log in or print credentials, and a child cannot spawn, commit, push, write handoffs or end the session.
7. **No default route.** A spawn without a model, or with one that names no family, is refused before any provider is asked. A fallback would pick a model nobody chose.

## Consequences

- A broken route is visible at once with its reason.
- Adding a program means one provider and one route; nothing else changes.
- `spawn_status` answers for every provider.

## Alternatives

- **On and off switches per provider:** daily edits. Rejected.
- **Automatic fallback to another model:** hides failures and changes who reviews whom. Rejected.

## Amendment 1 (2026-12-31)

One earlier provider and the family that depended on it are gone. Its old log lines stay readable, a child that ran on it cannot be resumed.
