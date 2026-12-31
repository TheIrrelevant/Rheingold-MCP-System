<!-- ---metadata---
type: readme
description: Public overview of Rheingold, an MCP server and hook engine that gives several AI coding hosts one rulebook, one persona system and one session protocol.
last-updated: 2026-12-31
-->

# Rheingold MCP System

**One rulebook, one persona system, one session protocol across Claude Code, Cursor, Codex and Antigravity.**

> **Source-available for review only. No use permitted without written permission from Kraftreich.**

Rheingold is a local MCP server plus a hook engine. It sits between AI coding hosts and a workspace and makes every host follow the same rules: how a session starts, which persona is active, which files may be written, how work is planned, how sub-agents are spawned and how a session ends.

Repository: https://github.com/TheIrrelevant/Rheingold-MCP-System

## Contents

1. [Authorship](#authorship)
2. [The problem it solves](#the-problem-it-solves)
3. [Single source of truth](#single-source-of-truth)
4. [Architecture and how it works](#architecture-and-how-it-works)
5. [Architecture rule and arch-check](#architecture-rule-and-arch-check)
6. [Session lifecycle](#session-lifecycle)
7. [Memory across sessions: handoffs and experience](#memory-across-sessions-handoffs-and-experience)
8. [Plan and calendar sync](#plan-and-calendar-sync)
9. [Hook rules](#hook-rules)
10. [Configuration](#configuration)
11. [MCP tools](#mcp-tools)
12. [Host adapters](#host-adapters)
13. [Working with several models](#working-with-several-models)
14. [Gate engine](#gate-engine)
15. [Personas and skills](#personas-and-skills)
16. [ComfyUI: image, video and 3D generation](#comfyui-image-video-and-3d-generation)
17. [Agent pings: Warhammer 40k voice lines](#agent-pings-warhammer-40k-voice-lines)
18. [Touchbar Rheingold: sessions on the Touch Bar](#touchbar-rheingold-sessions-on-the-touch-bar)
19. [Repository layout](#repository-layout)
20. [How it is wired](#how-it-is-wired)
21. [Design principles](#design-principles)
22. [Screenshots](#screenshots)
23. [Licence](#licence)

All code links point into `.agents/mcp/rheingold/src/` (the MCP server and hooks) or into the packages under `.agents/packages/` (spawn, comfy, arch-check, pings). Links name a file, not a line. Excerpts are short and copied from the named file.

## Authorship

Rheingold was designed and is directed by **Ugur Ozkan, AI Systems Architect**. He defined the architecture, the rules, the persona system and the workflows, and reviewed the results. The code itself was written by AI coding agents (Claude Code, Cursor, Codex and Antigravity) working under that architecture, those rules and those reviews. The repository is also a working example of the method: the agents that wrote it were governed by the same hooks they implemented.

## The problem it solves

Working with several AI hosts on one workspace creates drift:

- Each host has its own instruction file format, its own hook events and its own idea of a "sub-agent".
- Rules written for one model are invisible to another, so the same mistake gets fixed again in every tool.
- An agent can start work before it knows the rules, write files nobody can navigate later, kill processes it did not start, or publish content without approval.
- Long tasks break when the context fills up, and the next session starts from zero.

Rheingold answers this with one source of truth (`MEMORY.md` plus `USER-PREFERENCES.md`), one MCP server that every host loads, and one hook entry point (`hook.ts`) that every host forwards its events to. Hosts only carry thin adapter configs; no rule is copied into a host.

## Single source of truth

`MEMORY.md` is the only authority for rules. Every other instruction file is a router that points its host there:

- `AGENTS.md` is the startup entrypoint that Codex and Cursor read natively. It holds no rules, only the start protocol and a pointer to `MEMORY.md`.
- [`.claude/CLAUDE.md`](.claude/CLAUDE.md) imports `MEMORY.md` for Claude Code (`@../MEMORY.md`).
- The user's personal preferences live in `USER-PREFERENCES.md`, never in `MEMORY.md`.
- `session_begin` ([`beginSession`](.agents/mcp/rheingold/src/features/session/logic/begin.ts)) delivers both files in its payload; a host that already has `MEMORY.md` in its context says so (`memoryLoaded`) and gets only the preferences. A spawned child is told to read both files first ([`RULES_PREAMBLE`](.agents/packages/spawn/src/prompt.ts)) or gets them with its system prompt. So a model that ignores its host's instruction file still receives the rules.

A rule lives once. To add one, search `MEMORY.md` for the topic and edit that bullet, or add one bullet in the matching section; a personal preference goes to `USER-PREFERENCES.md` as one bullet. Host files and personas never copy rules.

```mermaid
flowchart LR
  C[".claude/CLAUDE.md"] --> M["MEMORY.md<br/>the only rulebook"]
  A["AGENTS.md<br/>router for Codex, Cursor"] --> M
  M --> B["session_begin payload<br/>memory + preferences"]
  U["USER-PREFERENCES.md"] --> B
  B --> H["every host session"]
  B --> K["every spawned child"]
```

## Architecture and how it works

```mermaid
flowchart LR
  subgraph Hosts
    CC[Claude Code]
    CU[Cursor]
    CX[Codex]
    AG[Antigravity]
  end

  subgraph Adapters
    A1[.claude/settings.json]
    A2[.cursor/hooks.json]
    A3[.codex/hooks.json]
    A4[.agents/hooks.json]
  end

  CC --> A1
  CU --> A2
  CX --> A3
  AG --> A4

  A1 --> H[hook.ts]
  A2 --> H
  A3 --> H
  A4 --> H

  H --> X["hosts/codex.ts, hosts/agy.ts<br/>payload rewrite"]
  X --> E["hosts/engine.ts runHook<br/>ordered HOOK_RULES, 15 rules"]
  H --> E
  E --> R["features/*/rules.ts<br/>one rule per feature"]
  E --> Y["hosts/reply.ts<br/>host wire format"]

  CC -. MCP stdio .-> S["server.ts<br/>rheingold MCP server"]
  CU -. MCP stdio .-> S
  CX -. MCP stdio .-> S
  AG -. MCP stdio .-> S

  S --> TG["plugins.ts TOOL_GROUPS"]
  TG --> T1[session, workspace]
  TG --> T2[plan and calendar]
  TG --> T3[handoff, experience]
  TG --> T4[agency, ideas]
  TG --> T5[spawn]
  TG --> T6[comfy]
  TG --> T7[gates]
  T5 --> SP["@rheingold/spawn<br/>Claude, Codex and Gemini CLIs"]
  T6 --> CF["@rheingold/comfy<br/>ComfyUI HTTP client, templates, jobs log"]
  CF -. HTTP .-> CS["ComfyUI server<br/>local or remote GPU"]
  T7 --> GE["gate engine<br/>.agents/gates, git, the check of the repo"]
  T2 --> SW["native/calendar.swift<br/>EventKit bridge, macOS"]
```

The code-true design lives next to the code: [`ARCHITECTURE.md`](.agents/mcp/rheingold/ARCHITECTURE.md) (layers, modules, ports, the HookRule contract and order, key flows, state, errors, tests) and the decision records in [`adr/`](.agents/mcp/rheingold/adr/0001-source-of-truth-and-one-way-sync.md) (0001 to 0023). [`AGENTS.md`](.agents/mcp/rheingold/AGENTS.md) is the package guide.

### Layers, features and plugins

The rheingold package is a Profile B package (MCP server, CLI and hook runtime) of the workspace rule [`.agents/architecture/RULE.md`](.agents/architecture/RULE.md): layered, Clean, feature-based and plugin-based. The layer of a file follows from its name:

| Layer | Files | Job |
|---|---|---|
| entry | [`server.ts`](.agents/mcp/rheingold/src/server.ts), [`hook.ts`](.agents/mcp/rheingold/src/hook.ts), [`plugins.ts`](.agents/mcp/rheingold/src/plugins.ts), [`plugins/hooks.ts`](.agents/mcp/rheingold/src/plugins/hooks.ts) | build the adapters, wire the plugin lists |
| backend | `hosts/{engine,reply,codex,agy}.ts`, `features/*/tools.ts`, `features/*/rules.ts` | MCP tools (zod schemas), hook rules, host payloads |
| business | `features/*/logic.ts`, `features/*/logic/*` | the rules themselves, pure, over ports |
| data | `features/*/io.ts`, `features/*/store.ts`, `hosts/snapshot.ts` | feature stores over the file system port |
| external | `features/*/external.ts` | the one file that imports a workspace package (`@rheingold/spawn`, `@rheingold/comfy`, `@rheingold/arch-check`) |
| infra | [`src/infra/`](.agents/mcp/rheingold/src/infra/index.ts) | one adapter per system port: paths, clock, file system, temp store, git, calendar bridge, transcripts, usage snapshot, pinger, config |
| shared | [`src/kernel/`](.agents/mcp/rheingold/src/kernel/index.ts) | types, ports, the `HookRule` contract, session owners, layout patterns, shell tokenizer, file checks |

- **Features.** Each feature owns its slice under `src/features/<name>/` (session, workspace, plan, handoff, experience, agency, ideas, spawn, gates, comfy, generate, arch, file-rules, profile-lock, vault, content-band, process-guard, advisor-budget, git-hooks, pings, touchbar). No feature imports another; what two features share is a kernel helper or a port wired in `plugins.ts`.
- **Plugins.** Two static lists, one line per plugin (`// plugin:<id>`): `TOOL_GROUPS` in [`plugins.ts`](.agents/mcp/rheingold/src/plugins.ts) (session, experience, handoff, plan, agency, ideas, spawn, comfy, workspace, gates, in registration order) and `HOOK_RULES` in [`plugins/hooks.ts`](.agents/mcp/rheingold/src/plugins/hooks.ts) (15 rules in execution order). Removing a line removes that tool group or rule and nothing else.
- **Ports.** Business code never reads files, paths or the time itself. It receives ports ([`kernel/ports.ts`](.agents/mcp/rheingold/src/kernel/ports.ts), [`kernel/plugin.ts`](.agents/mcp/rheingold/src/kernel/plugin.ts)) from the factories in the plugin lists, so most tests run on the in-memory fakes in [`infra/fakes.ts`](.agents/mcp/rheingold/src/infra/fakes.ts).
- **Personal values only in config.** Names and folders come from `rheingold.config.json` through [`infra/config.ts`](.agents/mcp/rheingold/src/infra/config.ts) ([Configuration](#configuration)).
- **Enforced.** `npm run check:arch` runs [arch-check](#architecture-rule-and-arch-check) over the package: layer matrix, `node:` and vendor imports, feature edges, clock reads, re-export-only `index.ts`, cycles and the 200-line limit.

### Channel 1: the MCP server

- **Transport.** [`server.ts`](.agents/mcp/rheingold/src/server.ts) is a stdio MCP server (`@modelcontextprotocol/sdk`). Each host starts it from its MCP config as `node --experimental-strip-types .agents/mcp/rheingold/src/server.ts`; there is no build step.
- **Registration.** `server.ts` builds the context (config, paths, clock, hash, log) and the infra ports once, then calls every factory in `TOOL_GROUPS` and registers its tools in list order. A tool call reaches the feature's `tools.ts`, which runs the feature logic over the ports its factory received.
- **Workspace root.** [`workspaceRoot`](.agents/mcp/rheingold/src/infra/root.ts) derives the root from the package's own location, so every path is relative to the workspace.
- **Where state lives.**
  - Per-session hook state (persona, first message, end protocol, approvals, gate task) is one flat JSON file per session, `<tmp>/rheingold-session/<session>.json`, written by [`createSessionStore`](.agents/mcp/rheingold/src/features/session/store.ts) over the temp store adapter ([`infra/temp-store.ts`](.agents/mcp/rheingold/src/infra/temp-store.ts)). Every key has one owning feature ([`SESSION_OWNERS`](.agents/mcp/rheingold/src/kernel/session-owners.ts)); a write by any other feature throws:

    | Keys | Owner |
    |---|---|
    | `persona`, `firstPrompt`, `personaAsked`, `begun`, `turn`, `touched`, `changes`, `watch`, `receipts`, `leftOpen`, `ending`, `stopBlocks`, `ended`, `child` | session |
    | `profileUnlocked` | profile-lock |
    | `archApproved`, `archTouched` | arch |
    | `generateApproved` | generate |
    | `approvedPosts`, `approvedTexts` | content-band |
    | `routeSwitch`, `pendingSpawns` | spawn |
    | `gateTask`, `gateCalls`, `gateSeen`, `testsApproved` | gates |

  - The long-term plan is `masterplan.md` at the workspace root ([`readPlan`](.agents/mcp/rheingold/src/features/plan/logic/query.ts)).
  - Handoffs live in `.agents/handoff/`, lessons in `.agents/experience/entries/`, the records of the gate engine in `.agents/gates/`.
  - Your own data (knowledge base, ideas, agency brands) lives in the folders named in `rheingold.config.json` ([Configuration](#configuration)); it is not part of this repository.

### Channel 2: the hook engine

The working method: [`hook.ts`](.agents/mcp/rheingold/src/hook.ts) reads the host name from argv and the event JSON from stdin. Codex and Antigravity payloads are first rewritten into the Claude shape by [`fromCodex`](.agents/mcp/rheingold/src/hosts/codex.ts) (shell tools become Bash, `apply_patch` becomes one Write per file) and [`fromAgy`](.agents/mcp/rheingold/src/hosts/agy.ts) (Antigravity tools map to Claude tool names, replies go back in its own strict format). [`isDuplicateRun`](.agents/mcp/rheingold/src/hosts/reply.ts) skips a Claude hook that fires inside Cursor, so each rule runs once. Then [`hookEngine`](.agents/mcp/rheingold/src/plugins/hooks.ts) builds the rules from `HOOK_RULES`, [`runHook`](.agents/mcp/rheingold/src/hosts/engine.ts) routes the payload by event name over them, and [`reply`](.agents/mcp/rheingold/src/hosts/reply.ts) writes the outcome in the host's wire format.

Every rule implements the [`HookRule`](.agents/mcp/rheingold/src/kernel/hook-rule.ts) contract: an id, a description and optional handlers, each taking only the event.

| Handler | Event | How results combine |
|---|---|---|
| `onSessionStart` | SessionStart | first text wins |
| `onPrompt` | UserPromptSubmit, beforeSubmitPrompt | texts joined in list order |
| `onPreTool` | PreToolUse | first deny wins, later rules are skipped |
| `onShell` | Cursor beforeShellExecution | first deny wins |
| `onAllowed` | after an allowed PreToolUse | all run |
| `onPostTool` | PostToolUse, afterMCPExecution | all run, first text wins |
| `onStop` | Stop | all run, first block text wins |
| `onSubagentStop` | SubagentStop | all run |
| `onNotification` | Notification, PermissionRequest | all run |
| `onSessionEnd` | SessionEnd | all run |

A prompt event carries the user's own text only: [`userText`](.agents/mcp/rheingold/src/kernel/prompt-text.ts) drops agent hand-backs, task notifications, system reminders and pasted blocks, so no permission phrase (`profile unlock`, `go generate`, `approve P03`, `approve EDT-06`, `approve architecture`) can come from agent output. A phrase counts only at the start of the message, one per message; a condition, negation or question after it drops it.

`HOOK_RULES`, in execution order:

| # | Rule id | Feature | Handlers |
|---|---|---|---|
| 1 | `session-gate` | session | session start: protocol; prompt: mark a spawned child; pre-tool: tool gate; post-tool: persona lock |
| 2 | `gates` | gates | prompt: approvals of a task; pre-tool, shell: hold the session of a task to its current gate; post-tool: bind the session |
| 3 | `session-flow` | session | prompt: end protocol or start protocol; allowed: track the written repository; post-tool: receipts, `session_end`; stop: Stop gate |
| 4 | `process-guard` | process-guard | pre-tool (shell, MCP code), shell |
| 5 | `file-rules` | file-rules | pre-tool (Read, Write, Edit) |
| 6 | `vault` | vault | pre-tool, shell; post-tool: `INDEX.md` rebuild |
| 7 | `arch` | arch | prompt: architecture approval and arch-check notes; pre-tool (Write, Edit), shell |
| 8 | `generate-gate` | generate | prompt: `go generate`; pre-tool: generation tools |
| 9 | `profile-lock` | profile-lock | prompt: `profile unlock`; pre-tool, shell |
| 10 | `advisor-budget` | advisor-budget | prompt: context size note |
| 11 | `content-band` | content-band | prompt: post approval; pre-tool, shell |
| 12 | `spawn-budget` | spawn | pre-tool (Agent tools); subagent stop: spawn log |
| 13 | `spawn-guard` | spawn | prompt: route switch; pre-tool, shell: unlogged spawns, logins, what a child may not do |
| 14 | `config-warning` | session | prompt: note while the config is missing or broken; pre-tool: writes while it is broken |
| 15 | `touchbar` | touchbar | observes only: one state record per session for Touchbar Rheingold |

- **Per-rule fail-open.** `runHook` guards every handler: a rule that throws is reported to stderr and in the reply, counts as allow or no text, and the other rules still run. A rule whose factory throws is left out when the list is built.
- **Outer fail-open.** Any error before or around the engine is reported and the hook allows. Only the git stages block on a failed check.

`.agents/mcp/rheingold/src/hook.ts` (the host branch):

```ts
    if (mode === "codex") {
      // Codex shares the Claude wire format for replies.
      out = respond("claude", payload, runCodex(root, payload, hostDeps(), engine("codex")));
    } else {
      out = isDuplicateRun(mode as Host, payload) ? "" : respond(mode as Host, payload, engine(mode as Host)(payload));
    }
```

### Trace 1: a file write is checked

1. The agent calls Write on `docs/notes.md`. The host fires `PreToolUse` (Cursor: `preToolUse`) and runs `hook.ts`.
2. `runHook` builds one tool event. Its `after()` is computed lazily and once: the Write content, or for an Edit the current file with the edit applied.
3. The rules run `onPreTool` in list order until the first deny. `session-gate` ([`gateTool`](.agents/mcp/rheingold/src/features/session/logic/gate.ts)) allows only rheingold and open tools until a persona is locked. `file-rules` ([`checkWrite`](.agents/mcp/rheingold/src/features/file-rules/logic.ts)) checks the file-language guard and the metadata header on the result. `vault` ([`checkVaultWrite`](.agents/mcp/rheingold/src/features/vault/logic/naming.ts)) checks archive, report and idea names. `arch` checks approvals, new packages and new repositories. `profile-lock` and `content-band` guard their folders and files.
4. The first deny goes back to the model with its reason. Otherwise every rule's `onAllowed` runs (the touched git repository is recorded for the end protocol), and after the write `PostToolUse` rebuilds the knowledge index.

`.agents/mcp/rheingold/src/hosts/engine.ts` (the pre-tool branch of `runHook`):

```ts
    case "pretooluse": {
      const ev = toolEvent(deps, payload, host);
      const verdict = phase === "effects" ? ALLOW : firstDeny(rules, log, "onPreTool", (r) => r.onPreTool?.(ev));
      if (verdict.allow && phase !== "check") each("onAllowed", (r) => r.onAllowed?.(ev));
      return { kind: "verdict", verdict };
    }
```

### Trace 2: a session starts

1. The first prompt fires `UserPromptSubmit` (Cursor: `sessionStart` first). `session-flow` calls the gate's [`onPrompt`](.agents/mcp/rheingold/src/features/session/logic/gate.ts), which stores the first message and returns the start protocol as context.
2. Every tool call is denied by [`gateTool`](.agents/mcp/rheingold/src/features/session/logic/gate.ts) except the open tools.
3. The model calls `session_begin` ([`beginSession`](.agents/mcp/rheingold/src/features/session/logic/begin.ts)), shows the persona table and asks the user.
4. The model calls `persona_select` ([`selectPersona`](.agents/mcp/rheingold/src/features/session/logic/begin.ts)). The `PostToolUse` hook runs `onPersonaSelected` in the same file, which writes the persona into the session state and replays the first message. A reply that is only a persona id unlocks the gate the same way.

`.agents/mcp/rheingold/src/features/session/logic/gate.ts` (the gate decision):

```ts
export function gateTool(deps: Pick<GateDeps, "session" | "folder">, id: string, toolName: string, host?: AgentHost): Verdict {
  if (deps.session.read(id).persona || isOpenTool(toolName)) {
    return { allow: true };
  }
  if (id === NO_SESSION) {
    return { allow: false, reason: `Session protocol: this host sent no session id, so no persona can be kept and ${toolName} stays blocked. Tell the user; a new session of the host usually sends one.` };
  }
  const server = serverLine(host, deps.folder);
  return {
    allow: false,
    reason: `Session protocol first. ${toolName} is blocked until a persona is selected: call session_begin, ask the user for a persona, then call persona_select.${server ? ` ${server}` : ""}`
  };
}
```

```mermaid
sequenceDiagram
  participant U as User
  participant H as Host
  participant K as hook.ts
  participant S as MCP server
  U->>H: first message
  H->>K: UserPromptSubmit
  K-->>H: context: SESSION PROTOCOL (gate closed)
  H->>S: session_begin(provider, model)
  S-->>H: rules, preferences, personas, open handoffs
  H->>U: persona table, which persona?
  U->>H: example-engineer
  H->>S: persona_select("example-engineer")
  S-->>H: identity, skills, plan with due items, calendar
  H->>K: PostToolUse persona_select
  K-->>H: context: persona locked, first message replayed
  Note over K: gate open, every later tool call runs through the rules
```

## Architecture rule and arch-check

[`.agents/architecture/RULE.md`](.agents/architecture/RULE.md) is the workspace architecture rule every repository and package follows once it declares a profile: A (UI app), B (server, CLI or hook runtime) or C (library). It fixes the layers and the dependency direction, features as the primary axis, plugins as static lists, contracts, the earn-it triggers against over-engineering, tests, a doc-before-code gate and how all of it is enforced. Each package declares its profile in the front matter of its `AGENTS.md`; the rheingold package has an `ARCHITECTURE.md` and an `adr/` folder.

[`@rheingold/arch-check`](.agents/packages/arch-check/AGENTS.md) (`.agents/packages/arch-check`, no dependencies) checks a package against that rule by import analysis. It knows Profile B and Profile C. Run it with `npm run check:arch` in a package that has the script (the rheingold MCP, spawn and comfy), or directly with `node --experimental-strip-types .agents/packages/arch-check/src/cli.ts <packageDir>`. Exit code 0 means clean, 1 errors, 2 a usage error or an undeclared profile. Files not yet moved can sit on a `## Legacy` list in the package's `AGENTS.md`; they are reported as warnings.

The `arch` hook rule ([`features/arch/rules.ts`](.agents/mcp/rheingold/src/features/arch/rules.ts), ADR 0013) applies parts of the rule on every write:

- A markdown write that adds a `status: approved` line passes only in a turn where the user's own message says `approve architecture`.
- A new `package.json` under `GITHUB/` or `.agents/` needs an `AGENTS.md` with a `profile:` line in its folder.
- The first source file in a repository under `GITHUB/` that has no commit yet needs an `ARCHITECTURE.md` with `status: approved` at the repository root.
- After a Write or Edit of a `.ts` file in a Profile B or C package, the next prompt gets that file's arch-check findings as a note. Findings never block the write.

## Session lifecycle

1. **Gate.** On the first prompt the session-gate hook injects the start protocol. Until a persona is selected, only a closed list of rheingold tools that start a session or read (plus the host's tool search and question tools) runs.
2. **`session_begin`.** Returns the workspace rules (`MEMORY.md`, unless the host already has them), the user preferences (`USER-PREFERENCES.md`), the persona table, the project MCP servers, open handoffs and the workspace tools.
3. **Persona choice.** The user picks a persona. A reply that is only a persona id also unlocks the gate.
4. **`persona_select`.** Locks the persona and returns its identity, its skills (available and missing), the plan with today's due items, and the next three days of the calendar.
5. **Work.** Every task maps to a plan item. Rules are enforced by the hooks on every tool call.
6. **Session end.** `session end` or `/end` ([`isEndRequest`](.agents/mcp/rheingold/src/features/session/logic/end.ts)) makes the hook inject the [`endProtocol`](.agents/mcp/rheingold/src/features/session/logic/end.ts): commit and push with a changelog, update the plan and run `plan_calendar_sync`, record a lesson with `experience_add`, write a handoff if an item is mid-way, then `session_end`. `onStop` in the same file blocks the Stop event up to `MAX_STOP_BLOCKS` = 3 times while a touched repository is unpushed or `session_end` has not passed. A child never runs the end protocol.

## Memory across sessions: handoffs and experience

Three stores keep work alive across sessions, each with one job:

| Store | Lifetime | Holds |
|---|---|---|
| `masterplan.md` | long-term | every task, its order and its date |
| `.agents/handoff/<project>.md` | short-term | the state of one plan item left mid-way |
| `.agents/experience/` | permanent | lessons: what to do and what not to do |

### Handoffs

A handoff exists for one situation: a plan item is left mid-way because the context is full, the session resets or the session ends. It is never a place for long-term work or for plan items; those stay in `masterplan.md`.

- **Writer.** [`writeHandoff`](.agents/mcp/rheingold/src/features/handoff/logic/handoffs.ts) writes `.agents/handoff/<project>.md`, or `<project>--<item>.md` for one of several tracks, through the handoff store ([`io.ts`](.agents/mcp/rheingold/src/features/handoff/io.ts)) and reports linked files that do not exist. Replacing the note of another session needs its `revision`, so two sessions cannot overwrite each other unseen. [`handoffText`](.agents/mcp/rheingold/src/features/handoff/logic/note.ts) builds the text.
- **Front matter.** `type`, `description`, `project`, `revision`, `session`, `model`, `persona`, `updated`, `status` (`open` while items remain, otherwise `done`) and `progress` (done / total).
- **Sections.** Task, Progress, Done, Remaining, Next step, and when given: Linked files (with a `(missing)` mark), Run and check, Notes and warnings.
- **Reading.** [`readHandoff`](.agents/mcp/rheingold/src/features/handoff/logic/handoffs.ts) returns the note. `listOpenHandoffs` in the same file feeds `session_begin` with every handoff whose status is `open`, newest first, so the next session (any model, any host) sees it before starting.
- **Closing.** A new `handoff_write` with no remaining items sets the status to `done`, and the item is ticked in the plan.
- **Who writes.** Only the parent session. The `spawn-guard` rule denies `handoff_write` in every child.

Example (invented project):

```markdown
---
type: handoff
description: Current handoff for example-project.
project: example-project
revision: 3
session: 3f1c9a7e
model: claude-opus
persona: example-engineer
updated: 2026-11-20T17:42:10.000Z
status: open
progress: 2/4
---
# Handoff: example-project

## Task

Add CSV export to the report page.

## Progress

2 of 4 done, 2 remaining.

## Done

- [x] Export service with tests (commit a1b2c3d)
- [x] Download button wired to the service

## Remaining

- [ ] Large-file streaming
- [ ] Changelog entry

## Next step

Replace the in-memory buffer in src/export.ts with a stream and add a test for a 50k-row report.

## Run and check

npm test in packages/report

## Notes and warnings

The old export endpoint is still used by the admin page; do not remove it.
```

### Experience

Lessons are small and searchable, so an agent never has to load a whole history into its context.

- **Recording.** [`addExperience`](.agents/mcp/rheingold/src/features/experience/logic.ts) takes `project`, `kind` (`do` or `do-not`) and `lesson`, and writes one file per lesson: `.agents/experience/entries/<project-slug>/<timestamp>.md`. Lessons recorded in the same second get a numeric suffix instead of overwriting each other.
- **Searching.** `searchExperience` in the same file scores the bullets of the experience files by the query words (with a bonus for the project's own files) and returns at most eight matching lessons, not the files. The session rules tell agents to search before writing in a project.
- **Required at the end.** [`sessionEnd`](.agents/mcp/rheingold/src/features/session/logic/close.ts) fails until an experience file was written today and, when work remains, until a handoff was written today.

Example entry:

```markdown
---
type: experience-entry
description: do-not lesson for example-project.
last-updated: 2026-11-20
---

# Do Not

- Do not read the whole export fixture in a test; build the 3-row fixture inline.
```

**How they tie together.** `masterplan.md` says what to do, a handoff says where an unfinished item stands, and experience says how to avoid the last mistake. The end protocol injected by the hook walks through all three in order: commit and push, update the plan, `experience_add`, `handoff_write` if an item is mid-way, then `session_end`.

## Plan and calendar sync

`masterplan.md` at the workspace root is the long-term source of all work. Its sections are `Daily Jobs`, `Now`, `Next`, `Parked` and `Done` (headings may carry a colour emoji). `persona_select` returns the plan through [`readPlan`](.agents/mcp/rheingold/src/features/plan/logic/query.ts), including [`recurringDue`](.agents/mcp/rheingold/src/features/plan/logic/recurring.ts): the items due today and every line whose tag could not be read.

### Tags

[`parseRecurring`](.agents/mcp/rheingold/src/features/plan/logic/recurring.ts) reads the `Daily Jobs` section line by line.

| Tag | Meaning |
|---|---|
| `[date: 2026-12-04]` | one day; several dates separated by commas |
| `[date: 2026-12-04 18:30]` | one day with a time |
| `[daily]`, `[daily: weekdays]` | every day, or Monday to Friday |
| `[weekly: mon]`, `[weekly: tue,thu]` | on these weekdays |
| `[monthly: start]`, `[monthly: end]`, `[monthly: 15]` | first day, last day, or a day number (31 means the last day) |
| `; from 2026-12-01`, `; until 2027-01-31` | a window for any repeating tag |
| `; 09:00` or `[weekly: fri 09:00]` | a time for a repeating item |

### Generated views

[`applyViews`](.agents/mcp/rheingold/src/features/plan/logic/view.ts) renders a month grid with an agenda and a 7-column week table between the markers `<!-- calendar-view:month:start -->` ... `<!-- calendar-view:month:end -->` and the matching `week` markers; [`refreshPlanView`](.agents/mcp/rheingold/src/features/plan/logic/query.ts) writes them back into `masterplan.md`. They are regenerated when the plan is read and on every `plan_calendar_sync`. Never edit them by hand; the parser skips them.

### Syncing to macOS Calendar

[`syncPlanCalendar`](.agents/mcp/rheingold/src/features/plan/logic/sync.ts) reads the calendar name from the plan's front matter (`calendar: <name>`), turns the items into calendar items with [`planCalendarItems`](.agents/mcp/rheingold/src/features/plan/logic/calendar-items.ts), and hands them as JSON to [`native/calendar.swift`](.agents/mcp/rheingold/native/calendar.swift), an EventKit bridge that the calendar adapter [`createCalendarBridge`](.agents/mcp/rheingold/src/infra/calendar-bridge.ts) compiles with `swiftc` on first use and caches in `~/Library/Caches/rheingold/`.

- **All-day and silent** by default: an item without a time becomes an all-day event with no alarm.
- **Timed and important:** an item with a time becomes a 30-minute event with an alarm 30 minutes before.
- **Repeating items** become one event with a recurrence rule (daily, weekly on the given days, monthly on the given days) that starts on the first due day and ends at `until`. Series that already ended are left out.
- **Only its own events.** Each event's notes start with `rheingold:<id>`, where the id is a hash of the item line. Sync removes tagged events whose id is gone and creates the missing ones; a changed line becomes a new event. Events without the tag, that is the user's own appointments, are never touched.
- **Reading.** `calendar_read(days)` ([`readCalendarEvents`](.agents/mcp/rheingold/src/features/plan/logic/sync.ts)) returns the events of all calendars, and `persona_select` includes the next three days, so the agent can order the day's work around fixed appointments. `RHEINGOLD_NO_CALENDAR=1` turns calendar access off.

`.agents/mcp/rheingold/src/features/plan/logic/calendar-items.ts` (timed vs silent, the stable id; the hash comes in as a port):

```ts
function toCalendar(item: RecurringItem, today: Date, hash: ShortHash): CalendarItem[] {
  const timed = item.time ? { time: item.time, durationMin: 30, alarmMin: TIMED_ALARM } : {};
  const tag = `[${item.cadence}${item.when ? `: ${item.when}` : ""}${item.time ? ` ${item.time}` : ""}]`;
  const base = { title: titleOf(item.task), notes: `masterplan.md Recurring ${tag}\n${item.task}`, ...timed };
  const key = `${item.cadence}|${item.when}|${item.time ?? ""}|${item.from ?? ""}|${item.until ?? ""}|${item.task}`;
  if (item.cadence === "date") {
    return tokensOf(item).filter((date) => inWindow(item, date)).map((date) => ({ id: `d-${hash(`${key}|${date}`)}`, date, ...base }));
  }
```

`.agents/mcp/rheingold/native/calendar.swift` (the ownership filter):

```swift
func tag(_ event: EKEvent) -> String? {
  event.notes?.split(separator: "\n").first { $0.hasPrefix(marker) }.map { $0.dropFirst(marker.count).trimmingCharacters(in: .whitespaces) }
}
```

Example plan:

```markdown
---
calendar: Work
---
## Daily Jobs
- [daily: weekdays] Check the inbox
- [weekly: tue,thu; until 2026-12-31] Publish the weekly note
- [monthly: end] Month report
- [date: 2026-12-04 18:30] Demo call

## Now
- [ ] Finish the export feature
```

Result in the `Work` calendar: a silent all-day series Monday to Friday, a silent Tuesday and Thursday series ending on 31 December, a silent series on the last day of each month, and a timed event on 4 December from 18:30 to 19:00 with an alarm at 18:00. The `Now` item stays in the plan only.

## Hook rules

Each rule is an engineering guardrail for agents: it turns a written convention into something the agent cannot skip. Code paths are under `.agents/mcp/rheingold/src/`.

| Rule | What it enforces | Code | Test |
|---|---|---|---|
| Session gate | Only a closed list of rheingold tools runs before `persona_select`. | [`gateTool`](.agents/mcp/rheingold/src/features/session/logic/gate.ts) | [`session-gate.test.ts`](.agents/mcp/rheingold/src/session-gate.test.ts) |
| Metadata header | A write whose result has no metadata header in its first 20 lines is blocked (YAML frontmatter for Markdown, a `---metadata---` comment block for code). Legacy files without one stay editable; JSON, lockfiles and common config files are exempt. | [`checkWrite`](.agents/mcp/rheingold/src/features/file-rules/logic.ts), [`hasMetadata`](.agents/mcp/rheingold/src/kernel/checked-path.ts) | [`logic.test.ts`](.agents/mcp/rheingold/src/features/file-rules/logic.test.ts) |
| File-language guard | A write that adds lines with the characters set in the config (here: Turkish) is blocked, so the conversation language stays out of files; the git `pre-commit` stage checks the same. Existing lines never block. The characters come from the config key `blockedChars` (`turkish`, or the characters themselves; without it nothing is blocked). | [`newTurkishLines`](.agents/mcp/rheingold/src/kernel/file-checks.ts), [`checkWrite`](.agents/mcp/rheingold/src/features/file-rules/logic.ts) | [`logic.test.ts`](.agents/mcp/rheingold/src/features/file-rules/logic.test.ts), [`git.test.ts`](.agents/mcp/rheingold/src/git.test.ts) |
| Metadata-first reading | The first read of a file with a header returns only the header; reading again passes. | [`checkRead`](.agents/mcp/rheingold/src/features/file-rules/logic.ts) | [`logic.test.ts`](.agents/mcp/rheingold/src/features/file-rules/logic.test.ts) |
| Changelog | In a repository with `CHANGELOG.md`, the git `pre-commit` hook requires it to be staged and the `pre-push` hook requires outgoing commits to change it. | [`preCommit`, `prePush`](.agents/mcp/rheingold/src/features/git-hooks/logic.ts) | [`git.test.ts`](.agents/mcp/rheingold/src/git.test.ts) |
| Process guard | Shell and MCP code may not run broad kills (`pkill`, `killall`, `kill 0`, `kill -1`, process-group kills, `pgrep`-fed kills), app-quitting `osascript`, `shutdown`, `reboot` or `launchctl` stops. | [`checkCommand`, `checkCode`](.agents/mcp/rheingold/src/features/process-guard/logic.ts) | [`process-guard.test.ts`](.agents/mcp/rheingold/src/process-guard.test.ts) |
| Profile lock | Nothing under the profile folder (layout key `profile`) is written, moved or deleted, by tools, shell or MCP code, unless the user's own prompt says `profile unlock` for that turn. | [`checkProfileTool`, `onProfilePrompt`](.agents/mcp/rheingold/src/features/profile-lock/logic/lock.ts), [`checkProfileCommand`](.agents/mcp/rheingold/src/features/profile-lock/logic/shell.ts) | [`profile-lock.test.ts`](.agents/mcp/rheingold/src/profile-lock.test.ts), [`profile-shell.test.ts`](.agents/mcp/rheingold/src/profile-shell.test.ts) |
| Knowledge index | Each `index` folder directly below the knowledge root has a generated `INDEX.md`, rebuilt after every write, move and delete. | [`onVaultChange`](.agents/mcp/rheingold/src/features/vault/logic/index-tree.ts) | [`vault-index.test.ts`](.agents/mcp/rheingold/src/vault-index.test.ts) |
| Knowledge naming | Archive posts are date-named in English month folders, reports are dated with the month's last day, ideas carry exactly `ideaTags` distinct tags. Locations and name templates come from the layout. | [`checkVaultWrite`, `checkVaultCommand`](.agents/mcp/rheingold/src/features/vault/logic/naming.ts) | [`vault-rules.test.ts`](.agents/mcp/rheingold/src/vault-rules.test.ts), [`layout.test.ts`](.agents/mcp/rheingold/src/kernel/layout.test.ts) |
| Architecture (`arch`) | `status: approved` only in a turn where the user wrote `approve architecture`; a new `package.json` needs a declaring `AGENTS.md`; a repository without commits needs an approved `ARCHITECTURE.md` before its first source file; arch-check findings of written `.ts` files come back as a note on the next prompt (ADR 0013). | [`onArchPrompt`, `checkApproval`, `checkNewPackage`, `checkNewRepo`](.agents/mcp/rheingold/src/features/arch/logic.ts) | [`logic.test.ts`](.agents/mcp/rheingold/src/features/arch/logic.test.ts) |
| Generate gate | Every asset-generating tool (Krea generation and enhancement, Blender `generate_*`, Adobe `image_generative_expand` and `image_fill_area`, `comfy_generate`) runs only in a turn where the user's own prompt says `go generate`. Every other prompt closes it again; a spawned child never opens it (ADR 0014). | [`onGeneratePrompt`, `checkGenerate`, `GENERATION_TOOLS`](.agents/mcp/rheingold/src/features/generate/logic.ts) | [`logic.test.ts`](.agents/mcp/rheingold/src/features/generate/logic.test.ts) |
| Content band | Monthly content files are written section by section, each section only by its owner persona, each change closed by a new signature block, stage moves only by the stage owner. Shell may only read these files. | [`checkBand`](.agents/mcp/rheingold/src/features/content-band/logic/band.ts), [`checkBandCommand`](.agents/mcp/rheingold/src/features/content-band/logic/shell.ts) | [`content-band.test.ts`](.agents/mcp/rheingold/src/content-band.test.ts), [`band-shell.test.ts`](.agents/mcp/rheingold/src/band-shell.test.ts) |
| Band approval (part of content band) | A post moves from `master` to `approved` only in a turn where the user's own prompt says `approve P03` (also `approve P03 P04`, `approve post 3, 4`), for exactly those posts. Agents and children cannot open it (ADR 0014). | [`onApprovalPrompt`](.agents/mcp/rheingold/src/features/content-band/logic/approval.ts), [`checkStage`](.agents/mcp/rheingold/src/features/content-band/logic/band.ts) | [`approval.test.ts`](.agents/mcp/rheingold/src/features/content-band/approval.test.ts) |
| Gate engine | A task the user names moves through plan, UX evidence, approval, code, review and done. The engine decides from git, the check of the repository and its own record; an agent can only ask ([Gate engine](#gate-engine), ADR 0022, ADR 0023). | [`gatesRule`](.agents/mcp/rheingold/src/features/gates/rules.ts), [`requestMove`](.agents/mcp/rheingold/src/features/gates/logic/requests.ts) | [`gat-02.test.ts`](.agents/mcp/rheingold/src/gat-02.test.ts), [`gat-03.test.ts`](.agents/mcp/rheingold/src/gat-03.test.ts) |
| Spawn guard | Shell calls that start an unlogged agent (`claude -p`, `codex exec`, `agy -p`) go to `spawn_agent`. Agents never log in or print keys. A child cannot spawn, commit, push, write handoffs or end the session. | [`shellSpawn`](.agents/mcp/rheingold/src/features/spawn/logic/route.ts), [`credentialCommand`](.agents/mcp/rheingold/src/features/spawn/logic/guard.ts) | [`guard.test.ts`](.agents/mcp/rheingold/src/features/spawn/guard.test.ts) |
| Spawn budget | A Claude sub-agent is denied at 90% weekly usage or when the usage snapshot is older than 10 minutes. Every run is logged. A spawn run that reports a charge stops further spawns. | [`onAgentSpawn`](.agents/mcp/rheingold/src/features/spawn/logic/watch.ts), [`claudeSpawnBlock`, `assertNotStopped`](.agents/mcp/rheingold/src/features/spawn/logic/budget.ts) | [`spawn-budget.test.ts`](.agents/mcp/rheingold/src/spawn-budget.test.ts), [`spawn-stop.test.ts`](.agents/mcp/rheingold/src/spawn-stop.test.ts) |
| Advisor budget | Over a context limit (`RHEINGOLD_ADVISOR_MAX_CONTEXT`, default 400k tokens) the hook tells the main model not to call the advisor model. | [`advisorNote`](.agents/mcp/rheingold/src/features/advisor-budget/logic.ts) | [`advisor-budget.test.ts`](.agents/mcp/rheingold/src/advisor-budget.test.ts) |
| Config warning | While `rheingold.config.json` is missing (in a workspace that has `.agents/personas`) or broken, every prompt gets a note that the rules run on neutral defaults and so do not guard the workspace's own folders. | [`configWarningRule`](.agents/mcp/rheingold/src/features/session/rules.ts), [`createConfig`](.agents/mcp/rheingold/src/infra/config.ts) | [`config-warning.test.ts`](.agents/mcp/rheingold/src/config-warning.test.ts) |
| Agent pings (global) | Optional, outside the workspace too. `hook.ts pings <host>` plays a voice line on session start, prompt, stop, permission, compact and session end in Claude Code, Codex and Cursor, answers in each host's format and runs no other rule. Spawned children stay silent. Installed by `@rheingold/warhammer-40k-pings`; the voice pack is downloaded per machine, never shipped. | [`pingCategory`](.agents/mcp/rheingold/src/features/pings/logic.ts), [`hook.ts`](.agents/mcp/rheingold/src/hook.ts) (`pings` mode) | [`pings.test.ts`](.agents/mcp/rheingold/src/pings.test.ts) |

Apart from the optional agent pings, hooks only apply inside the workspace and skip `node_modules`, `dist`, `build`, `.git`, `.next`, `.cache`, `coverage`, `__pycache__`, `.turbo` and `.vercel` ([`isChecked`](.agents/mcp/rheingold/src/kernel/checked-path.ts), [`EXCLUDED_DIRS`](.agents/mcp/rheingold/src/kernel/exclusions.ts)).

## Configuration

The rules engine does not know any personal folder or name. Everything personal comes from `rheingold.config.json` at the workspace root (gitignored, it describes your own data), read by [`createConfig`](.agents/mcp/rheingold/src/infra/config.ts) and merged over neutral defaults. The config never throws: a missing file (in a workspace with `.agents/personas`) or a broken one yields the defaults plus a warning that the `config-warning` rule repeats on every prompt.

### Layout keys

Keys you leave out keep their default; `brand` is merged key by key; `index` replaces the default list ([`mergeLayout`](.agents/mcp/rheingold/src/kernel/layout.ts)). Name templates are compiled into patterns by [`templateBody`](.agents/mcp/rheingold/src/kernel/layout.ts), with the date and month parts captured so the rules can check them.

| Key | Default | Used by |
|---|---|---|
| `knowledge` | `knowledge` | knowledge root: profile glob checks, index rebuilds from the shell |
| `profile` | `knowledge/profile` | profile lock |
| `ideas` | `knowledge/ideas` | `ideas_catalog`, idea tag rule |
| `research` | `knowledge/research` | `money_catalog` |
| `agency` | `agency` | `agency_brands`, `agency_open`, content band, naming |
| `brand.guideline`, `brand.strategy`, `brand.content`, `brand.reports`, `brand.archive` | `guideline`, `strategy`, `content`, `reports`, `archive` | folders inside `<agency>/<platform>/<brand>/` |
| `contentFile` | `<YYYY-MM>/<YYYY-MM>.md` | the monthly content file inside the brand's content folder |
| `archiveName` | `<YYYY>/<Month>/<YYYY-MM-DD>-<kind>` | published posts (`.md`) and media (`-NN.<ext>`); `<kind>` is post or story |
| `reportName` | `<YYYY-MM-DD>-report.md` | monthly reports, dated with the month's last day |
| `ideaTags` | `5` | exact number of distinct tags on an idea |
| `spawnLog`, `spawnStop` | `logs/spawn-log.md`, `logs/spawn-stop.md` | spawn log and the charged-run stop file |
| `index` | profile, ideas, research, agency with descriptions | folder descriptions; the entries directly below `knowledge` get a generated `INDEX.md` |

Template tokens: `<YYYY>`, `<YYYY-MM>`, `<YYYY-MM-DD>`, `<Month>` (English month name), `<kind>`. The rule semantics stay fixed: archive folders must match the file date, reports are dated with the last day of their month, ideas carry exactly `ideaTags` tags.

### Names and roles

| Key | Default | Used by |
|---|---|---|
| `userName` | `the user` | how tool descriptions, denials and notes name the human who approves |
| `blockedChars` | unset | the characters the file-language guard blocks: `turkish`, or any characters |
| `node` | the running Node binary | the Node path written into git hooks by `hook.ts git install`; `RHEINGOLD_NODE` wins over it |
| `modes` | none | area (`agency`, `creative`, `pennybacker`) to the persona id that works there, named in the tool texts |
| `gates` | none | gate engine: `roles` (planner, developer, reviewer, ux: persona ids), `checks` (repository to its check command), `architecture.exempt` |
| `band` | none | content band role to the persona ids that may play it: `lizzy` (the lead), `copywriter` (Copy), `assets` (Assets), `social media manager` (Schedule and the post header), and one role per `Notes / <role>` section such as `brand manager`; a role missing from the map falls back to the `lizzy` personas, an empty list lets nobody write it |
| `personaNames` | none | persona id to the display name used in texts (falls back to the id) |
| `exampleBrand` | `Instagram/Acme` | the example brand id in the `agency_open` schema |
| `advisorName` | unset | the advisor model's name in the advisor budget note |
| `defaultGuideline` | unset | `{ "brand", "path" }`: the guideline `agency_open` points to when a brand has none |

Example `rheingold.config.json` (an agency nested inside the knowledge root, files named by month with a suffix):

```json
{
  "knowledge": "base",
  "profile": "base/me",
  "ideas": "base/notes",
  "agency": "base/brands",
  "brand": { "content": "posts", "archive": "done" },
  "contentFile": "<YYYY-MM>/<YYYY-MM>-content.md",
  "index": { "base/me": "About me.", "base/notes": "Notes.", "base/brands": "Brands." },
  "userName": "the user",
  "modes": { "agency": "elizabeth" },
  "band": { "lizzy": ["elizabeth"], "assets": ["elizabeth"] }
}
```

[`layout.test.ts`](.agents/mcp/rheingold/src/kernel/layout.test.ts) checks the merge rules and the compiled patterns on a neutral layout. A full example with every key is [`rheingold.config.example.json`](rheingold.config.example.json).

## MCP tools

The tools of each group are registered in that feature's `tools.ts`.

| Group | Tool | Purpose | Code |
|---|---|---|---|
| Session | `session_begin` | Rules, preferences, persona table, MCP servers, open handoffs, workspace tools. | [`session/tools.ts`](.agents/mcp/rheingold/src/features/session/tools.ts) |
| | `persona_select` | Lock the persona; return identity, skills, plan, due items, calendar. | [`session/tools.ts`](.agents/mcp/rheingold/src/features/session/tools.ts) |
| | `session_end` | Check that the end protocol is complete (lesson today, handoff when work remains). | [`session/tools.ts`](.agents/mcp/rheingold/src/features/session/tools.ts) |
| Plan and calendar | `plan_calendar_sync` | Write dated and repeating plan items into a macOS calendar and refresh the generated views. | [`plan/tools.ts`](.agents/mcp/rheingold/src/features/plan/tools.ts) |
| | `calendar_read` | Read upcoming events of all calendars. | [`plan/tools.ts`](.agents/mcp/rheingold/src/features/plan/tools.ts) |
| Handoff and experience | `handoff_write` | Write the short-term handoff of a project. | [`handoff/tools.ts`](.agents/mcp/rheingold/src/features/handoff/tools.ts) |
| | `handoff_read` | Read a project's handoff. | [`handoff/tools.ts`](.agents/mcp/rheingold/src/features/handoff/tools.ts) |
| | `experience_add` | Record one Do or Do Not lesson. | [`experience/tools.ts`](.agents/mcp/rheingold/src/features/experience/tools.ts) |
| | `experience_search` | Search lessons by project and task words. | [`experience/tools.ts`](.agents/mcp/rheingold/src/features/experience/tools.ts) |
| Catalogs | `agency_brands` | List agency brands as `<Platform>/<Brand>`. | [`agency/tools.ts`](.agents/mcp/rheingold/src/features/agency/tools.ts) |
| | `agency_open` | Open one brand (guideline, strategy, content months, reports). | [`agency/tools.ts`](.agents/mcp/rheingold/src/features/agency/tools.ts) |
| | `ideas_catalog` | The idea catalog. | [`ideas/tools.ts`](.agents/mcp/rheingold/src/features/ideas/tools.ts) |
| | `money_catalog` | The money-idea catalog. | [`ideas/tools.ts`](.agents/mcp/rheingold/src/features/ideas/tools.ts) |
| Spawn | `spawn_agent` | Start a child agent on a model of the Claude, GPT or Gemini family. | [`spawn/tools.ts`](.agents/mcp/rheingold/src/features/spawn/tools.ts) |
| | `spawn_resume` | Continue a child with its context. | [`spawn/tools.ts`](.agents/mcp/rheingold/src/features/spawn/tools.ts) |
| | `spawn_models` | List usable models. | [`spawn/tools.ts`](.agents/mcp/rheingold/src/features/spawn/tools.ts) |
| | `spawn_status` | Whether each provider can authenticate. | [`spawn/tools.ts`](.agents/mcp/rheingold/src/features/spawn/tools.ts) |
| | `spawn_log` | Read the log of all runs, filtered by provider, persona, status, reason and date. | [`spawn/tools.ts`](.agents/mcp/rheingold/src/features/spawn/tools.ts) |
| Workspace tools | `tool_info` | List third-party tools under `Tools/` or return one tool's `TOOL.md`. | [`workspace/tools.ts`](.agents/mcp/rheingold/src/features/workspace/tools.ts) |
| ComfyUI | `comfy_status` | Server health and queue of the ComfyUI server. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| | `comfy_templates` | List workflow templates with kind, owner personas and inputs. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| | `comfy_generate` | Queue one generation; owner personas only, behind the generate gate. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| | `comfy_job` | Job status; downloads finished outputs into the destination folder. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| | `comfy_cancel` | Cancel a pending or running job. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| Gate engine | `gate_open` | Open a task (team leads only) or select one. | [`gates/tools.ts`](.agents/mcp/rheingold/src/features/gates/tools.ts) |
| | `gate_status` | Where a task stands, what is possible next and who does it. | [`gates/tools.ts`](.agents/mcp/rheingold/src/features/gates/tools.ts) |
| | `gate_request_transition` | Ask for the next gate; the engine runs the check and answers yes or no. | [`gates/tools.ts`](.agents/mcp/rheingold/src/features/gates/tools.ts) |
| | `gate_submit_ux` | Hand in UX evidence for the plan, or the check of the built screen. | [`gates/tools.ts`](.agents/mcp/rheingold/src/features/gates/tools.ts) |
| | `gate_submit_review` | Give a verdict: pass, or revise with findings. | [`gates/tools.ts`](.agents/mcp/rheingold/src/features/gates/tools.ts) |
| | `gate_submit_fix` | Answer each finding with a commit or a refutation. | [`gates/tools.ts`](.agents/mcp/rheingold/src/features/gates/tools.ts) |

### The same tools on every host

All four hosts load the same server from their own config file, so every model in the workspace sees the same rheingold tools:

| Host | Config | Example |
|---|---|---|
| Claude Code | `.mcp.json` | [`.mcp.json.example`](.mcp.json.example) |
| Cursor | `.cursor/mcp.json` | [`.cursor/mcp.json.example`](.cursor/mcp.json.example) |
| Codex | `.codex/config.toml` | [`.codex/config.toml.example`](.codex/config.toml.example) |
| Antigravity | `~/.gemini/config/mcp_config.json` (global) | the same entry, with the absolute path of `server.ts` |

```json
{
  "mcpServers": {
    "rheingold": {
      "type": "stdio",
      "command": "node",
      "args": ["--experimental-strip-types", ".agents/mcp/rheingold/src/server.ts"]
    }
  }
}
```

The four files are independent: keeping them in sync is a workspace rule (change all four in the same edit), not something the code enforces. A server that only one host needs is simply declared in that host's file only.

**Assigning a tool to a persona.** Every persona on a host sees every tool of the servers that host loads; there is no hook that filters tools by persona. A tool is assigned to a persona by convention, through a tool skill `.agents/skills/<tool>/use/SKILL.md` that names an owner persona: the owner's identity lists the tool as its own, every other persona loads the tool skill before calling the tool, and anything that leaves the machine stays a human action. This is enforced by the skills and the rules in `MEMORY.md`, not by a hook. Example: [`.agents/skills/example-tool/use/SKILL.md`](.agents/skills/example-tool/use/SKILL.md) (owner persona `example-designer`). `session_begin` reports the project's server names from `.cursor/mcp.json`, or `.mcp.json` when that is missing ([`listProjectMcpServers`](.agents/mcp/rheingold/src/features/workspace/logic.ts)).

## Host adapters

| Host | Config | Events forwarded to `hook.ts` |
|---|---|---|
| Claude Code | `.claude/settings.json` | `UserPromptSubmit`, `PreToolUse` (all tools), `PostToolUse` (`persona_select`, `session_end`, `experience_add`, `handoff_write`, Write, Edit, NotebookEdit, Bash), `PostToolUseFailure`, `Stop`, `SubagentStop`, `Notification` (permission prompts), `SessionEnd` |
| Cursor | `.cursor/hooks.json` | `sessionStart`, `beforeSubmitPrompt`, `preToolUse`, `postToolUse`, `postToolUseFailure`, `afterMCPExecution`, `beforeShellExecution`, `subagentStart`, `stop`, `sessionEnd` |
| Codex | `.codex/hooks.json` | `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop`, `PermissionRequest`, `SessionEnd`; payloads rewritten by [`fromCodex`](.agents/mcp/rheingold/src/hosts/codex.ts) |
| Antigravity | [`.agents/hooks.json`](.agents/hooks.json) | `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `Stop`; payloads rewritten by [`fromAgy`](.agents/mcp/rheingold/src/hosts/agy.ts) |

Adding a host means adding a payload rewrite in `src/hosts/<host>.ts` and wiring it in `hook.ts`; rules are never copied into a host. New or changed hooks must be trusted once in Codex (`/hooks`).

## Working with several models

Claude Code, Cursor, Codex and Antigravity share one workspace without drifting apart:

- **Same rules for everyone.** `session_begin` ([`beginSession`](.agents/mcp/rheingold/src/features/session/logic/begin.ts)) delivers `MEMORY.md` and `USER-PREFERENCES.md` to every host.
- **One hook engine.** A rule fixed once in `src/features/<name>/rules.ts` applies to every model at once. Host differences live only in `src/hosts/`: the Codex and Antigravity payload rewrites, the Cursor event names and the reply shapes ([`reply`](.agents/mcp/rheingold/src/hosts/reply.ts)).
- **The model names the family.** `spawn_agent` takes `claude/<alias>`, `gpt/<model>` or `gemini/<model>`. The route table `.agents/spawn-routes.md` says which program runs a family ([`resolveRoute`](.agents/packages/spawn/src/routes.ts), ADR 0018): `claude -p`, `codex exec` or `agy -p`, each on the login of its CLI. Without the file the built-in routes count. A model without a family is refused; nothing is guessed.
- **No silent fallback.** A run that cannot start or stops comes back as `failed` with a reason class (`login-missing`, `quota-reached`, `rate-limited`, `timeout` and more, [`classify`](.agents/packages/spawn/src/failure.ts)), the raw text and the reset time when the program names one. It never moves to another model by itself.
- **Persona marker.** A spawned child's first prompt starts with `[rheingold persona=<id>]` ([`personaMarker`](.agents/packages/spawn/src/prompt.ts)). The gate ([`gate.ts`](.agents/mcp/rheingold/src/features/session/logic/gate.ts)) reads it, locks that persona without the interactive start, and `markChild` marks the session as a child: no end protocol, no approvals, no generation, no profile unlock.
- **The parent keeps control.** The `spawn-guard` rule denies a child every spawn, commit, push, handoff and session end.
- **Budget and cost guards.** [`onAgentSpawn`](.agents/mcp/rheingold/src/features/spawn/logic/watch.ts) reads the usage snapshot (`~/.claude/usage-snapshot.json`, or `RHEINGOLD_USAGE_FILE`, written by a status line script you provide) and denies new Claude agents at 90% weekly usage or when the snapshot is stale. A route can carry a monthly cap. A run that reports a charge on a route without one writes a stop file ([`recordCharge`](.agents/mcp/rheingold/src/features/spawn/logic/budget.ts)) and `assertNotStopped` in the same file blocks further spawns until the user deletes it.
- **Every run is logged.** One JSON line per run in `.agents/logs/spawn/<provider>/<YYYY-MM>.jsonl`, read with `spawn_log`, and a table row in the readable spawn log ([`createSpawnLog`](.agents/mcp/rheingold/src/features/spawn/io.ts)).
- **Continuity.** `spawn_resume` continues a child with its earlier context, persona and mode, also after a restart of the server, and handoffs let a different model pick up an item where the last one stopped.

`.agents/mcp/rheingold/src/features/spawn/logic/budget.ts` (the spawn budget check):

```ts
export function claudeSpawnBlock(usage: Usage, names: SpawnNames): string | undefined {
  const rest = `or wait, or ask ${names.userName}.`;
  if (!usage.fresh) {
    return `Claude usage is unreadable (no fresh ~/.claude/usage-snapshot.json; the statusline writes it every 60 s). No-extra-cost rule: do not spawn a Claude sub-agent; use spawn_agent with Codex (model gpt) or Gemini (model gemini); ${rest}`;
  }
  if ((usage.weekly ?? 0) >= WEEKLY_LIMIT) {
    return `Claude weekly usage is ${Math.round(usage.weekly ?? 0)}% (limit ${WEEKLY_LIMIT}%). Route the work to spawn_agent with Codex (model gpt) or Gemini (model gemini); ${rest}`;
  }
  return undefined;
}
```

| Role | Model and host | May do |
|---|---|---|
| Parent session | any host with the selected persona | everything the rules allow; commits, pushes, handoffs, session end |
| Claude sub-agent | Claude Code Agent tool, `subagent_type` = persona id | judgment work, reviews, content band sections it owns |
| Spawned child | Claude, GPT or Gemini model, started by `spawn_agent` | one task with its persona; no spawn, commit, handoff or session end |

## Gate engine

For work that has to be right, the user can run a step as a task. The MCP server keeps its state and decides every move; an agent asks, and git, the check of the repository and the record answer. A sentence in a report proves nothing to it.

```mermaid
flowchart LR
  P["planned<br/>a lead opens the task"] --> U["ux<br/>only for a user interface"]
  P --> A["approved<br/>the user writes approve EDT-06"]
  U --> A
  A --> I["implementing<br/>the repositories can be written"]
  I --> R["review<br/>check passed, another session judges"]
  R -->|revise with findings| I
  R -->|pass and a last check| D["done<br/>now it can be pushed"]
```

- **The user approves the plan as it is.** After `approve EDT-06` the step file is frozen; a changed plan needs a new approval ([`approveTask`](.agents/mcp/rheingold/src/features/gates/logic/requests.ts)).
- **The engine runs the check itself.** Each repository names its command in `gates.checks` of the config. A failed check stops the move and names what failed.
- **The reviewer did no work on the task.** It is a session of its own; every finding needs a location and evidence, every fix a commit or a refutation.
- **Existing tests are closed.** They change only in a turn where the user writes `approve tests EDT-06`.
- **Two verdicts without a pass hold the task.** Then the user decides.
- **User interfaces are checked twice:** the plan needs UX evidence with a source the engine can find, and the built screen is compared with it before the verdict.
- **Architecture first.** A new task on a repository below `GITHUB/` opens only when its `ARCHITECTURE.md` is approved.

Work without a task is not touched. The protocol the agents follow is [`.agents/rules/gates.md`](.agents/rules/gates.md); the decisions are ADR 0022 and ADR 0023. The personas it names (planner, builder, critic and so on) are examples: the config key `gates.roles` says who plays which role.

## Personas and skills

A persona is a role layer, not an authority. It lives in `.agents/personas/<id>/identity.md` with a small frontmatter (`name`, `description`, `type`, `triggers`) and fixed sections: Identity, Core Principles, Communication Style, Activation Protocol, Capabilities Table, Critical Actions or Decision Standard, Sub-Agents, Questions Asked. Skills live in `.agents/skills/<persona>/<skill>/SKILL.md` with `name` and `description` in the frontmatter; the capabilities table maps a trigger code to a skill.

**"the user".** Persona and skill files call the human operator "the user". It is only a name for the person who approves work; the code itself says "the user". Rename it in your own persona files if you prefer.

This repository ships three personas:

- `example-engineer` and `example-designer`: minimal templates that show the layout.
- `elizabeth`: one complete, production persona with all five of her skills, published as a showcase.

### Elizabeth, the agency lead

Elizabeth ("Lizzy") is the Creative Director of a social media agency that runs inside the workspace. She directs and does not produce. Her five skills:

| Code | Skill | What it does |
|---|---|---|
| TO | `team-orchestration` | Runs the content band end to end. |
| CST | `creative-standards` | Writes the quality bar per discipline and brand, in observable terms. |
| CB | `creative-brief` | Turns a goal into a one-page production brief. |
| CC | `campaign-concept` | Builds a series: idea, arc, pieces, grid, channel adaptation. |
| CQ | `creative-review` | The final gate: ship, revise or kill, with notes per owner. |

**Starting the agency.** The user picks Elizabeth as the persona of the session. She calls `agency_brands`, asks which brand, calls `agency_open`, reads the guideline and strategy, then asks what the user wants and repeats it back before starting.

**The content band.** All work for one brand and month lives in one file: `<agency>/<platform>/<brand>/content/<YYYY-MM>/<YYYY-MM>.md` (default layout, configured in `rheingold.config.json`). Every post has a header with its stage, and sections owned by one persona each. The full rules are in [`docs/content-band.md`](docs/content-band.md). The working method: the `content-band` rule's [`bandVerdict`](.agents/mcp/rheingold/src/features/content-band/rules.ts) takes the file after the edit, `writerOf` in the same file identifies the writing persona (Claude sub-agent type, else the session persona), and [`checkBand`](.agents/mcp/rheingold/src/features/content-band/logic/band.ts) compares before and after post by post. Which personas play which band role comes from the config key `band`.

| Stage | Owner | Output |
|---|---|---|
| S1 copy | clara | `### Copy` per post |
| S2 assets | lion, nyx, richard, ando | Assets found in the knowledge base and embedded, or listed in `todo.md` for approval |
| S3 assembly | elizabeth | Assets on top, copy below |
| S4 schedule | klaus | Date, day and time; scheduling notes |
| S5 brand | karl | Brand review with a verdict |
| S6 quality | elizabeth | Her gate with a verdict |

`.agents/mcp/rheingold/src/features/content-band/logic/band.ts` (forward moves and the role that may make each):

```ts
const MOVES: Array<[string, string, string]> = [
  ["copy", "assets", "lizzy"],
  ["assets", "assembled", "lizzy"],
  ["assembled", "scheduled", "social media manager"],
  ["scheduled", "brand-review", "lizzy"],
  ["brand-review", "lizzy-gate", "brand manager"],
  ["brand-review", "copy", "brand manager"],
  ["brand-review", "assets", "brand manager"],
  ["lizzy-gate", "master", "lizzy"],
  ["master", "approved", "lizzy"],
  ["approved", "queued", "social media manager"],
  ["queued", "published", "social media manager"]
];
```

**Signature blocks.** Every changed section ends with a new fenced `signature` block (persona, role, model, stage, verdict where it applies, date). Old blocks are append-only (`checkSection` in [`band.ts`](.agents/mcp/rheingold/src/features/content-band/logic/band.ts)). A stage move must be made by the stage owner whose signature is at least as new as anyone else's in that post (`signedMove` in the same file).

**Enforced human-in-the-loop gate.** `lizzy-gate` requires the brand manager's approved signature; `master` requires Elizabeth's. The step that matters most, `master` to `approved`, is not a convention: the hook denies it unless the user's own prompt in the same turn says `approve <post-id>` (for example `approve P03 P04`). The prompt may name several posts (`approve P03 P04`, `approve post 3, 4`), and with several brands or months the one it means (`approve LinkedIn P03`). The approval belongs to the text as it stands at that moment. [`onApprovalPrompt`](.agents/mcp/rheingold/src/features/content-band/logic/approval.ts) runs inside the `content-band` rule on every user prompt, stores the approved post ids in the session state (keys `approvedPosts` and `approvedTexts`, owned by content-band) for that turn only, and stores none for a child; `checkStage` in [`band.ts`](.agents/mcp/rheingold/src/features/content-band/logic/band.ts) checks them (ADR 0014). Because the ids come only from the user prompt hook, no agent output can approve a post. Asset generation needs the user's `go generate` in the same turn (the [generate gate](#the-generate-gate)), and publishing through Buffer needs the user's explicit go; the social media manager then records the post id and moves the post to `queued` and `published`.

`.agents/mcp/rheingold/src/features/content-band/logic/band.ts` (in `checkStage`):

```ts
  if (to === "approved" && from === "master" && !approval.posts.includes(normalizePostId(post.id))) {
    return deny(`Post ${post.id}: master -> approved needs ${approval.userName}'s own approval in this turn: ${approval.userName} writes "approve ${post.id}" in their message`);
  }
```

**Orchestration.** Elizabeth spawns each worker as a Claude sub-agent with `subagent_type` set to the persona id, so the hook knows who is writing. One worker at a time: spawn, wait, review. On an objection she writes a signed rejection note and sends the same worker back, with a limit of three rounds per post. Untyped sub-agents cannot write to content files. Other models are not used for band work.

**How Lizzy runs the agency, as diagrams.** Paths use the default layout (`agency`, `content`, `archive`).

Request flow:

```mermaid
flowchart TD
  R["User request<br/>persona Elizabeth plus a goal"] --> L["Lizzy: agency_open, brief"]
  L --> W["Typed band workers<br/>subagent_type = persona id"]
  W --> S["Each writes only its own sections<br/>and signs them"]
  S --> K["karl: brand review"]
  K -->|approved| G["lizzy-gate: Lizzy's quality gate"]
  K -->|rejected| W
  G --> M["stage master: report to the user"]
  M -->|"user writes approve id"| A["approved"]
  A --> Q["klaus: queued in Buffer"]
  Q --> P["published"]
  P --> X["archive folder of the brand"]
```

Stages, the role that may make each move, and the enforced gate:

```mermaid
stateDiagram-v2
  [*] --> copy
  copy --> assets: lizzy
  assets --> assembled: lizzy
  assembled --> scheduled: social media manager
  scheduled --> brand_review: lizzy
  brand_review --> lizzy_gate: brand manager, needs approved signature
  brand_review --> copy: brand manager
  brand_review --> assets: brand manager
  lizzy_gate --> master: lizzy, needs her approved signature
  master --> approved: lizzy, only after the user's approve message
  approved --> queued: social media manager
  queued --> published: social media manager
  published --> [*]
```

(`brand_review` and `lizzy_gate` stand for the stages `brand-review` and `lizzy-gate`; Lizzy may also send any post back to an earlier stage.)

Who writes which section of a post:

```mermaid
flowchart LR
  clara --> C["Copy section"]
  lion --> AS["Assets section and embedded media"]
  nyx --> AS
  richard --> AS
  ando --> AS
  klaus --> SM["Notes, Social Media Manager<br/>and the post header time"]
  karl --> BM["Notes, Brand Manager"]
  elizabeth --> LZ["Notes, Lizzy<br/>and the file head"]
```

**What you supply.** The band personas (karl, klaus, clara, lion, nyx, richard, ando) are not part of this repository. Add each one as `.agents/personas/<id>/identity.md` (same layout as Elizabeth and the examples) and, for band workers, a Claude worker definition `.claude/agents/<id>.md` that states who they are, which sections they own and their stage. The brand folders under the agency folder (guideline, strategy, content, reports, archive, all named in `rheingold.config.json`) are your own data.

## ComfyUI: image, video and 3D generation

The ComfyUI connector lets the agency's producers generate images, short videos and 3D assets on a [ComfyUI](https://github.com/comfyanonymous/ComfyUI) server, either on the same machine or on a GPU workstation in the network. It has three parts:

- [`@rheingold/comfy`](.agents/packages/comfy/AGENTS.md) (`.agents/packages/comfy`): a dependency-free client for the ComfyUI HTTP API, workflow templates and the jobs log. [`ComfyClient`](.agents/packages/comfy/src/client.ts) covers `GET /system_stats`, `POST /upload/image`, `POST /prompt`, `GET /history/{id}`, `GET /queue`, `GET /view`, `POST /interrupt` and `POST /queue` (delete). It polls; there is no WebSocket.
- Five MCP tools in the `comfy` feature ([`features/comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts)), one tool group in `TOOL_GROUPS`. Only [`features/comfy/external.ts`](.agents/mcp/rheingold/src/features/comfy/external.ts) imports the package.
- The generate gate hook ([`features/generate/logic.ts`](.agents/mcp/rheingold/src/features/generate/logic.ts)) and the tool skill [`.agents/skills/comfy/use/SKILL.md`](.agents/skills/comfy/use/SKILL.md), which every caller reads before any `comfy_*` call.

The connector is tested against a mock ComfyUI server ([`mock-server.ts`](.agents/packages/comfy/src/mock-server.ts)) that emulates the endpoints above ([`tools.test.ts`](.agents/mcp/rheingold/src/features/comfy/tools.test.ts) runs the tools on it). It has not been run against a live ComfyUI server in this repository's tests, and the example workflows depend on the models and nodes installed on your server.

### Local setup (reference)

1. Run ComfyUI on the same machine (`python main.py`). Its HTTP API answers on `http://127.0.0.1:8188`, which is the connector's default. Install the models your templates need.
2. No environment variables and no token are needed.
3. Put your templates in `comfy/workflows/` at the workspace root. The three examples in [`.agents/packages/comfy/examples/workflows/`](.agents/packages/comfy/examples/workflows/_metadata.yaml) are a starting point.
4. Check the connection with `comfy_status`, then list the templates with `comfy_templates`.
5. Jobs are logged in `comfy/jobs.jsonl`. Finished outputs are downloaded into the folder passed as `destination`, normally the brand's monthly asset folder. The whole `comfy/` folder is gitignored.

### Remote setup (GPU workstation over LAN or VPN)

1. Start ComfyUI on the workstation so that it listens beyond localhost (`python main.py --listen 0.0.0.0 --port 8188`) and is reachable only inside the LAN or VPN.
2. Set `RHEINGOLD_COMFY_URL=http://<host>:8188` in the host environment. ComfyUI has no authentication of its own: if the network is not trusted, put a reverse proxy with a bearer token in front of it and set `RHEINGOLD_COMFY_TOKEN`. The token is read from the environment only, sent only as an `Authorization: Bearer` header, and never written to a file, the jobs log or an error message.
3. Templates, the jobs log and the downloaded outputs stay in the workspace. Only uploaded input images and generated outputs travel over HTTP.

Other settings: `RHEINGOLD_COMFY_TIMEOUT_MS` (per request, default 30000), `RHEINGOLD_COMFY_WORKFLOWS` (default `comfy/workflows`), `RHEINGOLD_COMFY_JOBS` (default `comfy/jobs.jsonl`), `RHEINGOLD_TZ` (job timestamps). The resolution order is in [`resolveConfig`](.agents/packages/comfy/src/config.ts).

### Templates and metas

A template is a ComfyUI workflow exported with "Save (API Format)" as `<name>.json`, plus a sidecar `<name>.meta.json` that declares the kind (`image`, `video` or `3d`), the owner personas and the named inputs. Each input maps to one node field:

```json
{
  "kind": "image",
  "owners": ["art-director"],
  "inputs": {
    "prompt": { "target": "6.inputs.text", "type": "string" },
    "seed": { "target": "3.inputs.seed", "type": "integer", "required": false }
  }
}
```

[`loadTemplate`](.agents/packages/comfy/src/templates.ts) checks that every target node and field exists in the workflow. `render` in the same file returns a patched copy and rejects unknown params, missing required params and wrong types. An input of type `image` takes a workspace image path, which is uploaded first, or a file name already on the server. Files outside the workspace are refused.

The shipped examples are `image-txt2img` (SDXL), `video-img2vid` (Stable Video Diffusion) and `3d-img2mesh` (Hunyuan3D v2). Each is marked `"example": true` and lists the models it `requires`.

### Owner personas

Exactly three roles may generate, each with its own kind:

| Generic id | Role | Kind |
|---|---|---|
| `art-director` | Art director | image |
| `video-director` | Video director | video |
| `architectural-designer` | Architectural designer | 3d assets and architectural visuals |

The example metas use these generic ids. A workspace maps them to its own persona ids in the `owners` field of each meta. `comfy_generate` takes a `persona` argument and refuses any persona that is not an owner of the template ([`assertOwner`](.agents/packages/comfy/src/submit.ts)). Other personas may still read status, templates and jobs.

### The five tools

| Tool | Purpose | Code |
|---|---|---|
| `comfy_status` | Server health (version, GPU, VRAM) and the queue. Read-only. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| `comfy_templates` | Templates with kind, owners, inputs, required models, example flag. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| `comfy_generate` | Queue one job: template, params, persona, job label, destination folder. Behind the generate gate and the owner check. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| `comfy_job` | Job status. When done, downloads the outputs once as `<label>-NN.<ext>` into the destination. Without a job id, the latest jobs. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |
| `comfy_cancel` | Remove a pending job from the queue, or interrupt it when it is the running job. | [`comfy/tools.ts`](.agents/mcp/rheingold/src/features/comfy/tools.ts) |

### The generate gate

Generation spends credits or GPU time and produces assets nobody approved yet, so it needs the user's go in code, like the content band's approval. The gate is one general hook rule, `generate-gate` ([`features/generate/rules.ts`](.agents/mcp/rheingold/src/features/generate/rules.ts), ADR 0014), and it covers every asset-generating tool, not only ComfyUI:

- **Which tools.** [`GENERATION_TOOLS`](.agents/mcp/rheingold/src/features/generate/logic.ts) is one line per tool family, a server name pattern and a tool name pattern: Krea (`generate_*`, `enhance_*`, `remove_background`, `swap_video`, `ad_studio_generate_ad`, `drama_studio_shoot_units`, `execute_node_app`, `export_motion_mp4`), Blender (`generate_*`), Adobe (`image_generative_expand`, `image_fill_area`) and rheingold's `comfy_generate`. MCP tool names are matched by server and tool whatever the host prefix (`mcp__<server>__<tool>`, or Cursor's `MCP:<tool>`, where the tool name alone decides). Adding a generator is one line.
- **Opening.** On every user prompt, `onGeneratePrompt` opens the gate for that turn when the user's own message starts with `go generate`, and closes it on every other prompt (session key `generateApproved`, owned by the generate feature). A spawned child's prompt never opens it.
- **Checking.** Before each tool call, `checkGenerate` denies a generation tool outside an open turn and tells the agent to ask the user first with what it will generate, the model and the cost.

`.agents/mcp/rheingold/src/features/generate/logic.ts`:

```ts
export function checkGenerate(session: SessionPort, userName: string, id: string, tool: string): Verdict {
  if (!isGenerationTool(tool) || session.read(id).generateApproved === true) return { allow: true };
  return {
    allow: false,
    reason: `${tool} generates assets and spends credits or GPU time: ask ${userName} first with what you will generate, the model and the cost; it runs only in a turn where ${userName} writes "go generate" at the start of their own message (ADR 0014).`
  };
}
```

### Jobs log

Every queued job is appended to `comfy/jobs.jsonl` as one JSON line, and every status change appends another; the latest line of a job id is its current record ([`readJobs`](.agents/packages/comfy/src/jobs.ts)). A record holds the job id and label, persona, template, kind, a hash of the params (not the prompt text), the ComfyUI prompt id, the server URL (never the token), the destination, status, output paths, queue and update times in `RHEINGOLD_TZ`, wall time and server run time, an optional cost note, and the error of a failed job.

### Control stages

```mermaid
flowchart TD
  B["Agency lead: brief for a post"] --> P["Owner persona picks a template,<br/>drafts params and a job label<br/>in the content file"]
  P --> H1{"Human gate 1, generate gate hook<br/>user writes go generate"}
  H1 -->|no go| P
  H1 -->|go| G["comfy_generate"]
  G --> OC{"Owner check<br/>persona in the template owners"}
  OC -->|not an owner| X["refused"]
  OC -->|owner| C["ComfyUI server<br/>local 127.0.0.1 port 8188 or remote"]
  C --> J["comfy_job downloads outputs<br/>to the brand asset folder"]
  J --> K["Brand manager review"]
  K -->|rejected| P
  K -->|approved| L["Lead's gate"]
  L --> H2{"Human gate 2, approval gate hook<br/>user writes approve P03"}
  H2 -->|approved| S["Scheduled: queued and published<br/>by the social media manager"]
```

1. **Skill first.** The [comfy skill](.agents/skills/comfy/use/SKILL.md) is mandatory before any `comfy_*` call and fixes the flow.
2. **Human gate 1.** The generate gate hook denies `comfy_generate` (and every other generation tool) without the user's `go generate` in the current turn.
3. **Owner check.** The tool refuses a persona that is not an owner of the template.
4. **Workspace bounds.** The destination must be inside the workspace, uploaded inputs must be workspace image files, and downloaded file names cannot leave the destination folder.
5. **Review.** Outputs go through the content band like any asset: brand manager review, then the lead's gate.
6. **Human gate 2.** The approval gate: a post becomes `approved` only after the user's `approve <post-id>`. Generations that were not approved are never used, and rejected candidates are deleted once a post is final.
7. **Never publish.** The connector only writes into the workspace. Publishing stays with the social media manager after approval.

## Agent pings: Warhammer 40k voice lines

An optional package, [`@rheingold/warhammer-40k-pings`](.agents/packages/warhammer-40k-pings/AGENTS.md), plays a short voice line when an agent needs your attention. It works in Claude Code, Codex and Cursor, with any model and in any folder. It is sound only: no pop-ups, no icons, no tab titles.

| Moment | Category | Claude / Codex | Cursor |
|---|---|---|---|
| Session starts | `session.start` | SessionStart | sessionStart |
| Prompt taken | `task.acknowledge` | UserPromptSubmit | beforeSubmitPrompt |
| Task done | `task.complete` | Stop | stop |
| Permission needed | `input.required` | Notification / PermissionRequest | - |
| Context compacted | `resource.limit` | PreCompact | preCompact |
| Session ends | `session.end` | SessionEnd | sessionEnd |

Each host calls [`hook.ts pings <host>`](.agents/mcp/rheingold/src/hook.ts). That mode runs only the pings logic ([`pingCategory`](.agents/mcp/rheingold/src/features/pings/logic.ts)), so no workspace rule leaves the workspace. Spawned children stay silent.

```sh
cd .agents/packages/warhammer-40k-pings
RHEINGOLD_NODE=$(command -v node) sh install.sh   # global hooks + default voice pack
sh ping.sh --toggle                               # mute / unmute everywhere
sh install.sh --uninstall                         # remove only these hooks
```

Codex asks you to trust the new hooks once in `/hooks`.

**Voice pack.** The default pack is the Dawn of War Chaplain by Hamidhasan Ahmed: [Hamidhasan/openpeon-wh40k-chaplain](https://github.com/Hamidhasan/openpeon-wh40k-chaplain). Its lines come from *Warhammer 40,000: Dawn of War*, and the pack is licensed CC-BY-NC-4.0. This repository does not distribute the audio. It ships no sound files and no transcript of the lines. The pack is meant for personal, non-commercial use, so if you want it for your own setup, take it from the author's repository. [`fetch-pack.sh`](.agents/packages/warhammer-40k-pings/fetch-pack.sh) does that for you on install. It downloads the pack at its pinned tag, checks every sha256 against the pack manifest, and keeps it in `~/.rheingold/pings`, outside the repository. Any other pack in the [OpenPeon registry](https://openpeon.com/packs) works the same way: `sh fetch-pack.sh <pack-name>`.

## Touchbar Rheingold: sessions on the Touch Bar

![The bar with a Claude session and four other sessions as keys](.agents/packages/touchbar-rheingold/assets/bar.png)

A small macOS app that shows the running sessions on the MacBook Pro Touch Bar: model, state, context and plan usage. The `touchbar` hook rule of this server feeds it; it also works alone, without this server.

**It has its own repository, with the download, the guide and an MIT licence: [Touchbar-Rheingold](https://github.com/TheIrrelevant/Touchbar-Rheingold).** The folder `.agents/packages/touchbar-rheingold` here is a copy of it.

## Repository layout

```
.
├── AGENTS.md                      startup entrypoint for every agent
├── MEMORY.md.example              workspace rules template
├── USER-PREFERENCES.md.example    personal preferences template
├── .mcp.json.example              MCP server config (Claude Code)
├── rheingold.config.example.json  layout, names and roles (copy to rheingold.config.json)
├── docs/
│   ├── content-band.md            content band rules and the approval gate
│   └── screenshots/               screenshots (added later, with demo data)
├── .agents/
│   ├── architecture/RULE.md       workspace architecture rule (profiles A, B, C)
│   ├── hooks.json                 hook config of Antigravity
│   ├── rules/gates.md             protocol of the gate engine
│   ├── mcp/rheingold/
│   │   ├── ARCHITECTURE.md        code-true architecture of the package
│   │   ├── AGENTS.md              package guide
│   │   ├── adr/                   architecture decision records 0001 to 0023
│   │   ├── native/calendar.swift  EventKit bridge (macOS)
│   │   └── src/
│   │       ├── server.ts          MCP server entry
│   │       ├── hook.ts            single hook entry for every host, git, pings
│   │       ├── plugins.ts         TOOL_GROUPS (one line per tool group)
│   │       ├── plugins/hooks.ts   HOOK_RULES (one line per hook rule, in order)
│   │       ├── kernel/            types, ports, HookRule, session owners, layout, file checks
│   │       ├── infra/             one adapter per system port, config
│   │       ├── hosts/             rule engine, reply formats, Codex and Antigravity rewrites
│   │       ├── features/          one folder per feature: tools.ts, rules.ts, logic, io, external
│   │       ├── testkit/           test kits for the integration tests
│   │       └── *.test.ts          integration and composition tests
│   ├── packages/arch-check/       @rheingold/arch-check: architecture check by import analysis
│   ├── packages/comfy/            @rheingold/comfy: ComfyUI client, templates, jobs log, examples
│   ├── packages/spawn/            @rheingold/spawn: provider contract, Claude, Codex and Antigravity providers, routes
│   ├── packages/warhammer-40k-pings/  @rheingold/warhammer-40k-pings: global agent event pings (pack fetched per machine)
│   ├── personas/                  elizabeth, example-engineer, example-designer
│   ├── packages/touchbar-rheingold/   copy of Touchbar Rheingold (MIT)
│   └── skills/                    elizabeth (5 skills), example-engineer, example-tool, comfy
├── .claude/                       CLAUDE.md, settings.json (hooks)
├── .cursor/                       hooks.json, mcp.json.example
└── .codex/                        hooks.json, config.toml.example
```

## How it is wired

This section documents the setup for readers of the source. It is not a licence to install or run the software; see [Licence](#licence).

- **Runtime.** Node.js 22.13 or newer runs the TypeScript directly with `--experimental-strip-types`. The calendar bridge needs macOS and `swiftc`. `spawn_agent` needs the CLI of the family it runs (Claude Code, Codex or Antigravity's `agy`), logged in by the user.
- **Packages.** `.agents/mcp/rheingold` and each package under `.agents/packages/` have their own `package.json`; the MCP server depends on `@rheingold/spawn`, `@rheingold/comfy` and `@rheingold/arch-check` through `file:` links, and reaches each one only through its feature's `external.ts`.
- **Workspace files.** `MEMORY.md`, `USER-PREFERENCES.md`, `masterplan.md` and `rheingold.config.json` sit at the workspace root (templates: `*.example`). They are gitignored as personal data, like the default `knowledge/` and `agency/` folders and the `comfy/` folder (your workflows and the jobs log).
- **MCP configs.** One rheingold entry per host: `.mcp.json` (Claude Code), `.cursor/mcp.json`, `.codex/config.toml`, and for Antigravity its global `~/.gemini/config/mcp_config.json`. The `*.example` files show the entry.
- **Hook configs.** `.claude/settings.json`, `.cursor/hooks.json`, `.codex/hooks.json` and `.agents/hooks.json` call `node` from the PATH. `RHEINGOLD_NODE` overrides the Node binary for the pings and the git hook installer (`hook.ts git install <repo>`); without it the installer uses the config key `node`, then the running Node.
- **Environment.** `RHEINGOLD_TZ` (spawn log and job time zone), `RHEINGOLD_NO_CALENDAR`, `RHEINGOLD_USAGE_FILE`, `RHEINGOLD_ADVISOR_MAX_CONTEXT`, `RHEINGOLD_NODE`, `RHEINGOLD_CODEX_TIMEOUT_MS`, `RHEINGOLD_TOUCHBAR_APP`, `RHEINGOLD_CHILD` (set by the spawn package for a child), and for the ComfyUI connector `RHEINGOLD_COMFY_URL`, `RHEINGOLD_COMFY_TOKEN`, `RHEINGOLD_COMFY_TIMEOUT_MS`, `RHEINGOLD_COMFY_WORKFLOWS`, `RHEINGOLD_COMFY_JOBS`.
- **Tests.** `npm test` in each package. In the MCP package it runs the integration tests in `src/*.test.ts` and the unit tests next to the code (`src/{features,kernel,infra,hosts}/**/*.test.ts`) with `RHEINGOLD_NO_CALENDAR=1`. Most unit tests run on the in-memory fakes in [`infra/fakes.ts`](.agents/mcp/rheingold/src/infra/fakes.ts); the hook tests run on a config fixture from [`testkit/config.test.ts`](.agents/mcp/rheingold/src/testkit/config.test.ts) in a temp folder, not on your own config. The server smoke test ([`server.test.ts`](.agents/mcp/rheingold/src/server.test.ts)) starts `server.ts` on the workspace the package sits in.
- **Architecture check.** `npm run check:arch` in the MCP package (and in spawn and comfy) runs [`@rheingold/arch-check`](.agents/packages/arch-check/AGENTS.md) and must report 0 errors.

## Design principles

- **One architecture model.** Every package declares a profile and follows [`.agents/architecture/RULE.md`](.agents/architecture/RULE.md): layers with inward dependencies, features that own their slice, plugins as static one-line lists, external libraries only inside their adapter. Decisions are recorded as ADRs before the code changes.
- **200-line files.** Source, test and script files stay under 200 lines and are split by responsibility; arch-check enforces it.
- **Metadata first.** Every file starts with a metadata header (description, layer, dependencies, last change), so agents navigate by headers instead of reading whole files.
- **One-way dependencies.** Packages depend in one direction; the MCP server uses `@rheingold/spawn`, `@rheingold/comfy` and `@rheingold/arch-check`, never the reverse.
- **An `AGENTS.md` per package** with purpose, profile, public API, dependencies, file map and test command.
- **One source of truth.** Rules live once in `MEMORY.md`; hosts only forward events.
- **Fail open.** A broken hook reports and allows; a broken rule is skipped while the others still run. It never locks the user out.
- **Human approval before anything leaves the machine.** Publishing, generation, architecture approvals and paid models need the human's explicit go, and the generate gate, the band approval and the `arch` rule enforce it in code.

## Screenshots

`docs/screenshots/` is reserved. Screenshots will be added later, made with demo data only.

## Licence

**Source-available for review only. No use permitted without written permission from Kraftreich.**

Kraftreich Proprietary Software License. Viewing and reading the source on GitHub for review and evaluation is permitted; installing, running, copying, modifying or any other use requires prior written permission. See `LICENSE`.

One exception: `.agents/packages/touchbar-rheingold` is under the MIT licence in its own `LICENSE`.

The R (`.agents/packages/touchbar-rheingold/Resources/r-glyph.json`, `.agents/mcp/rheingold/native/RheingoldCalendar.icns`) is the logo of Kraftreich. It is not part of the MIT licence and not free for other use.
