---
type: adr
description: Gate engine and backend in the rheingold MCP - per-task gate state owned by the MCP, transitions requested by agents and decided by the engine, findings with ids and a review round limit, one hook rule that enforces the current gate, on a shared approval reader and an atomic state store.
status: approved
approved-by: the user
approved-on: 2026-12-21
date: 2026-12-21
plan: docs/done/rheingold/gate-engine/gate-engine-00.md
inputs: docs/done/rheingold/system-review/notes/live-audit-2026-12-21.md (34 findings), docs/done/rheingold/system-review/system-review-00.md (SYS-01..10)
---

# ADR 0022: Gate engine and backend in the rheingold MCP

Numbers 0020 and 0021 belong to the archived new system (`archive/new-system-2026-12-21/`, tag `new-system-2026-12-21`) and are not reused.

## Context

- The old system is live again (MCP branch `old-system`). The step gates G3-G17 of the new system were removed because they read Markdown files (step file, approval block, review file) with parsers: agents spent their effort on the format, a gate checked form instead of work, and one step took 5 review rounds (CNT-02; SYS-03: 106.7M tokens in 103 runs).
- The MCP is the one component every host (Claude Code, Codex, Cursor, Pi, Antigravity) and every child shares: memory, persona, plan, handoff, session. Gate state belongs there, not in a model's context or in a Markdown file.
- The live audit (2026-12-21) shows the base every gate stands on is weak: the user's approval phrases are matched by plain regexes, so a negated, quoted or pasted phrase opens a permission (S2, A1; observed live the same day: a pasted text naming Claude and Codex opened the spawn route switch); the session file is read-modified-written without a lock (S3, H9); a rule that throws is skipped silently (H10).
- MCP tools alone cannot stop a write; the PreToolUse hook engine (`HOOK_RULES`) can, on every host.

## Decision

1. **Foundation first.** One shared approval reader (`kernel/approval.ts`): it reads only the user's own prompt text, ignores quoted, fenced and pasted blocks and negated phrases, and binds an approval to a named target (`approve EDT-06`). Generate, profile lock, content band, arch and route switch move to it. State files are written atomically (temp file + rename) with a per-key merge. A rule that throws reports one visible degraded line instead of passing silently.
2. **Gate state is MCP data, not Markdown.** One record per task in the gate store: task id (the step id, e.g. `EDT-06`), plan file, repos, `base_commit`, gate, review round, findings, transition history, and the sha256 of the plan file at approval (detects a changed plan; nothing is parsed from it).
3. **Gates of a task (state machine).** Five gates; a task ends `done` (the user, 2026-12-21: review, fix, verify and escalation are one gate). Who enters `planned` and what `review` asks of a UI task: changed by ADR 0023.

   | Gate | Entered by | Condition to enter, checked by the engine |
   |---|---|---|
   | `planned` | `gate_open` (planner or developer) | plan file exists |
   | `ux` | only a task marked `ui`; uxer submits the UX report | every claim carries verified evidence (decision 4) |
   | `approved` | the user only: `approve <task>` in his own prompt | approval reader; plan hash recorded; a `ui` task has passed `ux` |
   | `implementing` | developer | plan hash unchanged; `base_commit` recorded |
   | `review` | developer | a commit after `base_commit`; the repo's check command passes, run by the engine |

   Inside `review` the engine runs this flow:

   1. The developer submits the work; review round 1 runs.
   2. Pass (no open finding, a reviewer session other than the author session, check passing on the final commit): the task is `done`.
   3. No pass: the reviewer lists the revisions and missing items as findings; the developer fixes them and submits again; review round 2 runs, on those findings.
   4. Round 2 passes: `done`. Round 2 does not pass: no third round; the engine holds the task (`escalated: true`) and reports the current state to the user: findings fixed and verified, findings still open with their evidence, both verdicts, commits and check results.

   the user then decides: `accept <task>` (done as it is), `round <task>` (one more round) or a changed plan (back to `approved` after a new approval).
4. **UX gate: evidence for every claim.** uxer submits the report as items (`gate_submit_ux`): each claim has a confidence label and evidence of one of two kinds, `data` (a workspace file of real usage, analytics or test data, with the quoted line) or `published` (a URL or file of a published study, guideline or report, with the verbatim quote). The engine opens the file or fetches the URL and checks the quote is there, verbatim. A claim without verified evidence is stored as `assumption`: it may not carry a MEDIUM or HIGH label and may not be the only basis of a plan decision. The gate passes when every MEDIUM / HIGH claim is verified. No second model checks the sources; the engine does. Changed by ADR 0023: a second look at the built screen, in review.
5. **Findings have ids and a life cycle.** `CR-<n>` with location, impact and evidence; states `open`, `fixed`, `verified`, `rejected`. A developer rejects a finding only with evidence (command and output). From round 2 a reviewer verifies existing findings only; a new finding needs a failing check or a reproducible failure as evidence. Limit: 2 review rounds.
6. **Roles from personas.** `rheingold.config.json` `gates.roles`: developer (root, builder), reviewer (critic), planner (planner), ux (uxer); the user is the only approver. A tool call is checked against the session persona. Changed by ADR 0023: dslead is a planner too, and only a planner opens a plan.
7. **MCP tools.** `gate_open`, `gate_status` (gate, allowed actions, plan, open findings, round, budget), `gate_request_transition`, `gate_submit_ux` (claims with evidence), `gate_submit_review` (findings and verdict, also the verification of fixed findings), `gate_submit_fix` (finding ids, commit). No tool sets a gate directly.
8. **Enforcement by one hook rule** (`plugin:gates`, after the session gate): while a session is bound to a task, writes into the task's repos are allowed only to a developer in `implementing`, or in `review` while findings are open; a reviewer writes no source; `git push` of a task repo only when the task is `done`; existing test files only with `approve tests <task>` from the user. Sessions without a task are untouched, so quick work outside the flow stays free.
9. **Budget (later step).** `spawn_agent` takes an optional task id; the spawn log tokens of a task show in `gate_status`. A soft limit warns; a hard stop needs the user's decision in this ADR's amendment.
10. **Model choice is free.** The engine requires a fresh reviewer session, not a different model family; a task may name a reviewer model, nothing forces one (the user: multi-model work scattered the sessions).
11. **Out of scope.** Parsing step, review or DS files; DS and contrast gates; lint per edit; the existing guards' behaviour (generate, profile lock, process guard, content band) beyond moving their approval reading to step 1's reader.

## Consequences

- An agent cannot certify its own work: it asks, the engine decides from git, the check command and the record.
- A new session or a resumed child reads `gate_status` instead of carrying the review history; repeated findings stop at the round limit and come to the user.
- Shell writes can bypass a path check (SYS-06); the rule covers the known write forms (redirect, `sed -i`, `perl -pi`, `tee`, `cp`, `mv`, `rm`, scripts given a path), and the `review` and `done` transitions check the commit diff, which a bypass cannot avoid.
- New code is bounded: engine logic under 200 lines per file, one feature folder `features/gates`, one plugin line each for the tools and the hook rule; removing both lines removes the engine.

## Decisions taken

- D1 store: `.agents/gates/<task-id>.json` in the workspace, one file per task, written atomically (temp file in the same folder + rename, never remove-and-copy, so iCloud makes no conflict copies), ignored by git.
- D2 check command: run by the engine, from a per-repo command in `rheingold.config.json` `gates.checks`; the agent cannot submit a result instead.
- D3 tools: the six tools of decision 7.
- D4 UX evidence: the engine fetches a public URL to check the quote (only the URL leaves the machine) and opens workspace files for `data` evidence.

## Amendment 1 (the user, 2026-12-21, after review 3 of GAT-01a)

A permission phrase counts only when the user's message opens with it, after at most a few lead words ("ok, approve P03"): go generate, profile unlock, approve <ids>, approve architecture and the route switch. One message opens one permission. After `approve <ids>` only the sentence end, a courtesy or a new clause may follow; a negation, condition, question or hold after a phrase still drops it. `session end` opens no permission and may also close a message. Reason: three review rounds found new sentence shapes each time while the phrase could stand anywhere in the message. A repeated or multi-line `status` in front matter gives no authority.

## Amendment 2 (the user, 2026-12-22, GAT-07b)

A child started by `spawn_agent` for a task that is open is bound to it and has the rules of decision 8. Task and model reach it in a marker line that counts only in a process the spawner started. A session that is bound starts and resumes children only for its own task. A child reads the task and submits a verdict or UX evidence; opening, moving and fixing stay with the session that started it. A task the engine does not know is counted, not enforced. Reason: a child has a session of its own, so it worked outside the rules of its task, and without `session_begin` it had no certain author, so a spawned reviewer could not give a verdict.

## Amendment 3 (the user, 2026-12-23, GAT-08c)

A check in `gates.checks` may name `notes`: folders of the repo that hold no work. Open changes in them do not make the repo unclean, and a commit of notes alone does not move it; the engine takes the last commit that touched anything else, counts every merge, takes no commit of notes and no empty merge as a fix, and leaves notes out of the changed tests. A repo that holds only notes has no commit to start from. For `.agents` these are `handoff` and `experience`. Reason: since 2026-12-23 one repository holds the MCP and the notes of all sessions, so any handoff would have voided a submission. The check still runs in the work tree, so `notes` may only name folders its command does not read; that is the user's to keep, the engine does not prove it. Not covered on purpose: a commit during a running check still voids that run, which is then repeated; every other file of `.agents` counts for the task. Without `notes` a repo is read as before.

Implementation plan: written by planner from this ADR and the live audit (`docs/done/rheingold/system-review/notes/live-audit-2026-12-21.md`); no code before the user approves that plan and says `approve architecture`.
