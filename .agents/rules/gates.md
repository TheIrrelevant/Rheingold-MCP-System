---
type: rules
description: Protocol of the gate engine (ADR 0022) for every persona that works on a task, and the runbook for switching it on, checking it and taking it back. The skills point here instead of repeating it.
owner: maintainer
last-updated: 2026-12-31
last-model: claude-opus-5-6
last-change: Pi removed
---

# Gates

The rheingold MCP keeps the state of a task and decides every move. An agent asks; git, the check of the repo and the record answer. A step file, a review file or a sentence in a report proves nothing to it.

## When

- A task is opened only when the user says so for that step (pilot, see Stages). All other work runs as before: no gate tool, no task id.
- **Architecture first** (ADR 0023). A new task on a repo below `GITHUB/` opens only when the `ARCHITECTURE.md` at its top level has the status approved; otherwise `gate_open` answers `no-architecture`. Then example-architect writes the file outside a task and the user approves it with `approve architecture`. `gates.architecture.exempt` in `rheingold.config.json` names the repos that are not asked; an open task is never asked again.
- **Plans come from the leads.** planner plans engineering, dslead the design system; the engine checks only that a lead opens the task, not which area it is. Anyone else who names a task nobody opened gets `not-allowed`. The agency works outside git and opens no task: its plan is the monthly plan the user approves before production (`VAULT/3-Agency/AGENTS.md`).
- A task needs git repositories. A step that changes only files outside git (`MEMORY.md`, `docs/`, `VAULT/`, the host configs in `.claude`, `.codex` and `.cursor`) cannot be opened and stays in the old flow; say so in its log.
- `.agents` is one repository: the MCP, skills, personas, rules, packages and `hooks.json`, but not `packages/touchbar-rheingold`, which has its own. A change of the MCP brings its `mcp/rheingold/CHANGELOG.md` along; the git hook does not ask for it there. Its `handoff/` and `experience/` are notes (`notes` in `gates.checks`): writing or committing them moves no task; a merge always does, also an empty one. Only a commit while a check runs voids that run, also one of notes: repeat the call. `notes` never names a folder the check command reads. Every other open change there, also one of a session without a task, stops the check, and a commit of it counts as work of the task. So one task at a time in `.agents`, and nobody else changes or pushes that repo until it is done: a push would take the unreviewed commits along.
- The task id is the step id (`EDT-06`, `GAT-08b`).

## Every session of a task

1. Read `gate_status`, then select the task: `gate_open` with its `task.plan`, the paths of `task.repos` and `task.ui`; only a lead opens a new one, everyone else selects with the same call. `gate_status` alone binds nobody. Until its first accepted gate call a session is not held by the rules of the task. A spawned child is bound by its start and skips this; uxer cannot select and is bound by the first accepted `gate_submit_ux`.
2. Read `gate_status` before each move. `actions` says what is possible and who does it, `review.phase` who is next, `task.history` and `report` what the checks said. Every other gate tool answers in a few lines: `yes` and who is next, or `no` with the place and the reason of each open finding; a failed check names what failed and where. The status tells a finding whole while it waits for somebody and only by id, state and place once it is settled, the history as one line per entry. The files in `.agents/gates` keep everything. A change of `gates.checks` in the config counts from the next call, no server has to start again. Every other call takes `session`, the id of your own session (a child never uses that of its parent), and all but `gate_open` take `task.revision`; `stale` means read again.
3. A refusal says why and what leads on. Do that. Never repeat a refused call unchanged, with two exceptions: `check-running` (the same call again in a minute or two, files untouched until then) and the first `check-failed` a reviewer gets at a pass (Roles).
4. The result of a check is what the engine recorded. Never write "passed" for a check nobody ran.
5. A tool that is not in your tool list does not exist: do not wait for it and do not look for it twice. Write "not available" into the log and go on. This holds for the advisor too; it is a second opinion, not a gate.

### Taking over

A new session goes on from where the task stands and never starts it again.

| `gate_status` | Developer | Reviewer |
|---|---|---|
| `planned`, `ux` | wait for the UX evidence or for the user's `approve` | nothing |
| `approved` | ask for `implementing` | nothing |
| `implementing` | read the log, go on, submit | nothing |
| `review`, phase `verdict` | wait; change nothing | give the verdict; on a UI task after the screen check of uxer |
| `review`, phase `fix` | answer the open findings, submit again | wait |
| `review`, phase `held` | show the user the report and wait | nothing |
| `done` | push, bring the log into the step file | nothing |

## The way of a task

| Gate | Who | What |
|---|---|---|
| `planned` | planner or dslead | `gate_open` with the step file they wrote |
| `ux` (only `ui: true`) | uxer | `gate_submit_ux` for the plan as it is; a later change of the plan voids it |
| `approved` | the user | writes `approve EDT-06` at the start of an own message; from here on not one byte of the step file changes. The engine keeps the approval: `task.gate` stands for the `ready` status and the `approval` block of the file |
| `implementing` | root, builder | `gate_request_transition` to `implementing`; now the repos can be written |
| `review` | root, builder | commit, then `gate_request_transition` to `review`; the engine runs the check of each repo |
| screen check (only `ui: true`) | uxer | in `review`, before every verdict: `gate_submit_ux` with `commits` and `screens` (move `check-screen`); it spends no round |
| verdict | critic | `gate_submit_review`: `pass`, or `revise` with findings |
| fixes | root, builder | `gate_submit_fix` for every finding (a commit, or command and output that refute it), then `review` again |
| `done` | the engine | after a pass and a last check; only now the repo can be pushed |

- Two verdicts without a pass hold the task. Show the user the `report` of `gate_status` and wait. the user alone goes on, in a message with nothing else in it: `round EDT-06` (one more round) or `accept EDT-06` (done as it is), or changes the plan and approves it again.
- While a verdict is awaited nobody changes the repos.
- An existing test changes only after the user's `approve tests EDT-06`, in that turn, also by a patch: the hook reads the files `git apply`, `git am` and `patch` name. A patch it cannot read (a pipe, `patch <`, a file of the same line) counts for every test; give it as a file, `git apply <file>` or `patch -p1 -i <file>`. New tests need no word. With that word a changed test is no finding by itself; a weakened assertion, a deleted or skipped test or special-casing beyond what the user allowed still is.
- An agent never writes these phrases for the user, never writes `.agents/gates` and never changes `rheingold.config.json` from a session of a task.

## Where the work is written down

- The step file is frozen from the approval to `done`. Ticks, decisions, commits, deviations, `author_model` and `base_commit` go into `<work>-NN-log.md` beside it. After `done` the step file gets its status, date and last commit.
- The verdict lives in the engine. `review/<STEP-ID>.md` is a copy for people; the session that asked for the review writes it from the record. A reviewer writes no file.

## Roles

- **Developer.** One session at a time works on the task; another takes over as above. It spawns children only with `taskId` of its task.
- **Reviewer.** A session of its own: `spawn_agent` with persona `critic` and `taskId`, or one the user opens (it selects the task first). A sub-agent of the Agent tool shares the session of its parent and cannot give a verdict. Another model than the author's is the default (`claude/fable`); when the user names a model, that one reviews. Spawn a Claude reviewer in mode `agent`: in plan mode Claude cannot call the gate tools.
- The reviewer judges `review.commits` against the bases in `task.repos` and looks at each entry of `changedTests`. Every verdict rules on every finding that is not settled, also on one carried over from before a changed plan, which has no answer of the developer: `verified`, `rejected` with evidence (it falls away under the plan of now), or `open` with evidence. In round 2 a new finding needs a failure with command and output.
- `check-failed` at a pass: the same call once more, the check runs again (`check-running` in between is waited for). If it fails again, give `revise` with that command and output as the finding.
- **UX at the built screen.** The developer spawns uxer with `taskId` after each submission of a UI task; critic can read the code at the same time. uxer opens the built screen on `review.commits` and answers every decision of the approved report once: met or not, what was seen, and a file that shows it. The file is uxer's own, kept outside the repos and `.agents` (the `ux/` folder of the work) and written after the submission; it stays as it is until the verdict. New commits or another plan need a new look, a resubmission on the same commits keeps the one there is. Without it every verdict is refused with `no-screen`, and a pass also while a decision is unmet. A session that worked on the task cannot give it.
- **Verdict on a UI task.** critic reads `gate_status` again after the screen check (it raised the revision; `screen` has the views) and names every unmet decision as a finding of a `revise`. From round 2 on that finding needs a failure: as its command the `gate_status` call, as its output the view of the decision (id, met, seen, file). A decision that is a finding already gets the ruling `open` with that view as evidence.
- **UX.** The engine knows two kinds of evidence: `data` (whole lines of a workspace file; for product-ab, product-analytics, product-usertest) and `published` (a verbatim quote; a public https URL or a workspace file). Heuristic, synthetic and missing evidence is LOW and goes without `evidence`. The engine finds the quote; it does not know the ceilings of `.agents/schemas/ux.md`, so published stays at most MEDIUM by uxer's own hand. Every decision needs a verified claim.
- A child reads its task and submits a verdict, UX evidence or the screen check. Opening, moving and fixing stay with the session that started it.
