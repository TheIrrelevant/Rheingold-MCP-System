---
type: adr
description: Gates by role - a gate task on a project below GITHUB/ needs an approved ARCHITECTURE.md, only team leads open plans, and a UI task is checked by the ux role again at the built screen before a verdict.
status: approved
approved-by: the user
approved-on: 2026-12-24
date: 2026-12-24
changes: ADR 0022 decisions 3, 4 and 6; builds on ADR 0013
plan: docs/active/rheingold/gate-roles/gate-roles-00.md
---

# ADR 0023: Gates by role and the architecture gate

## Context

- A developer can open a plan of its own (ADR 0022 decision 3), so work can start without a lead.
- The engine does not know architecture; the arch rule (ADR 0013) asks only in a repo without commits.
- The UX gate looks at the design before the approval; nobody has to look at what was built.

## Options

1. Instructions only: no code, but nothing holds an agent that skips them.
2. A gate `architecture` and a gate `ux-review` in the state machine: visible, but new states for every task and record, also for those without a project or a screen.
3. Conditions on the moves there are, and one new move inside review.

## Decision

Option 3.

1. **Architecture.** `gate_open` makes a record only when each repo of the task below `GITHUB/` has `ARCHITECTURE.md` at its top level with one plain `status: approved`, read as the arch rule reads it. Repos named in `gates.architecture.exempt` are not asked. An open task is never asked again. The architecture is written and approved outside a task.
2. **Plans.** Only the role planner (planner for engineering, dslead for the design system) makes a record. Developer and reviewer select one that is open; a developer also one that is done. The agency works outside git; the monthly plan the user approved is its plan, and no code checks it.
3. **UX twice.** Before the approval as in ADR 0022 decision 4. In review of a UI task the ux role answers every decision of the approved report on the submitted commits (move `check-screen`): met or not, what was seen, and a workspace file whose SHA-256 is kept. No verdict before that, no pass while one is unmet. It spends no round. A session that worked on the task cannot do it. `accept` and `round` of the user do not ask for it.
4. **Records.** The condition of point 3 is asked of a new verdict, never of a stored history, so records from before stay valid. The schema stays 1.

## Constraints

- `features/gates` imports nothing from `features/arch`; `plugins/gates.ts` (entry) hands `isApproved` over as the port `GateDeps.design`. Checked by `check:arch`.
- `logic/design.ts`, `logic/screen-data.ts` and `logic/screen.ts` are business: no `node:` import, files only through `Places`. Checked by `check:arch`.
- `logic/design.ts` does not import `tasks.ts` (a cycle); it returns reason and recovery. Checked by `check:arch`.
- No repo name in code but the folder `GITHUB/`, as in the arch rule; the exempt repo stands in the config (ADR 0006). Not machine-checked.

## Consequences

- the user or a lead's session opens every plan; a spawned child still cannot.
- A UI task costs at least one more uxer run, and one for each new submission.
- Not covered: work without a task in a repo that has commits; a `status: approved` written by a shell command, because the arch rule looks at Write and Edit (closed on 2026-12-24 by amendment 1 of ADR 0013, APH-01; what it does not see stands there).
- An engine from before this ADR calls every record with `check-screen` broken, a done one too. Taking the engine back makes those unreadable until it returns, and holds the sessions bound to them.

## Over-engineering check

No new tool, gate, feature or package. Three small files in one feature, one port, one config key. Each has a use on the first day.
