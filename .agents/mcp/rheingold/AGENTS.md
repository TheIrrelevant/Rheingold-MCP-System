---
type: package-guide
description: Purpose, profile, public API, dependencies, file map, legacy list and test commands of the rheingold MCP (session gate, hooks, plan, handoff, experience, spawning).
profile: B
layer: entry
kind: platform
last-updated: 2026-12-31
last-model: claude-opus-5-6
last-change: "Pi removed"
---

# rheingold MCP

## Purpose

Workspace runtime for every host (Claude Code, Cursor, Codex, Antigravity): the MCP server (`src/server.ts`) with the session, plan, handoff, experience, agency, ideas, spawn and Example App tools, and the single hook entry (`src/hook.ts`) for host hooks, git stages and the global pings. Design: `ARCHITECTURE.md` and `adr/` in this package (code-true since S11; the approved workspace draft `docs/done/rheingold/ARCHITECTURE-draft.md` keeps the step plan and history).

## Public API (frozen)

- MCP tool names and input schemas (F6), snapshot in `src/server.test.ts`.
- Entry paths `src/server.ts`, `src/hook.ts` (F1, F2); `hook.ts` argv modes `claude|cursor|codex|agy|pings <host>|git pre-commit|pre-push|install`.

## Dependencies

`@modelcontextprotocol/sdk`, `zod`, `@rheingold/spawn` (`.agents/packages/spawn`), `@rheingold/comfy` (`.agents/packages/comfy`; env `RHEINGOLD_COMFY_URL`, `RHEINGOLD_COMFY_TOKEN`), `@rheingold/arch-check` (`.agents/packages/arch-check`: runtime for the arch hook notes in `features/arch/external.ts`, and the `check:arch` script by path). Writes the Touchbar Rheingold state folder `~/.rheingold/touchbar` (env `RHEINGOLD_TOUCHBAR_DIR`) and starts its bundle (env `RHEINGOLD_TOUCHBAR_APP`, default `.agents/packages/touchbar-rheingold/build/Touchbar Rheingold.app`, empty = never) (ADR 0015 amendment 3).

## Repository


## Legacy

Empty since S11b: every source file sits in the Profile B layout. The old shims live on as test kits in `src/testkit/` (test files without tests).

## File Map

Profile B layout: `src/server.ts`, `src/hook.ts`, `src/plugins.ts` (entry: TOOL_GROUPS, HOOK_RULES, hookEngine); `src/kernel/` (types, ports, HookRule, session owners, pure shared helpers; surface `kernel/index.ts`); `src/infra/` (one adapter per system port, in-memory fakes; surface `infra/index.ts`); `src/hosts/` (host boundary: `reply.ts`, `codex.ts` and `agy.ts` over `HostDeps`, `engine.ts` runs the hook rules in order, `snapshot.ts`; surface `hosts/index.ts`); `src/features/<feature>/` (logic, io, store, external, tools, rules, each with `index.ts`); `native/calendar.swift` (EventKit bridge). Tests sit next to the code; `src/*.test.ts` are the older integration tests, which call the legacy signatures through the test kits in `src/testkit/` (config fixture `testkit/config.test.ts`).

## Test

- `npm test` - unit tests and the composition smoke (`src/server.test.ts`, `src/hook.test.ts`); the test kits in `src/testkit/` are not run on their own.
- `npm run check:arch` - arch-check report (Profile B; legacy files warn).
- Both run only at checkpoints with the user's go.
- `node --experimental-strip-types scripts/gate-coverage.ts` - deployment check of the gate engine: names what is missing in the registrations, the five host configs and the running servers; reads only, ends with 1 when something is missing.
