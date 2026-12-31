---
type: adr
description: Particle playground - a sand box of grains for shaping forms before 3D modelling; own package with a local live page, thin pg_* tool group in rheingold.
status: withdrawn
date: 2026-12-11
approved-by: the user (2026-12-11, "approve architecture")
owner: maintainer
---

# 0016. Particle playground

> Withdrawn 2026-12-11 by the user ("bu playgroundu temizle, mcp den de araclarini kaldir, gerek yok"): the package `.agents/packages/particle-playground` and the `playground` tool group (pg_*) are removed. The text below is kept as history.

## Context

Modelling 3D forms by writing coordinates and Blender code is blind and brittle for a language model: topology breaks, parts intersect, errors pile up over many steps. the user's idea (brainstorm 2026-12-11): shape forms first with grains of sand, like a sand castle, in a sand box the user watches live; turn the grains into a surface when needed to read and measure it; take the chosen form to the 3D tools only when the design is settled. the user asked for it to stay simple.

## Decision

1. **Package `.agents/packages/particle-playground`** (`@rheingold/particle-playground`), shaped like `@rheingold/chess`: Profile C library (pure sand model and look) with a stated exception, its own local page (entry `src/main.ts`, HTTP transport `src/server.ts`, static `web/`). No dependencies. Port `PG_PORT`, default 4848, bound to 127.0.0.1. Data (kept forms) in `PG_DATA`, default `data/`.
2. **The page:** black canvas, white grains, drag to turn, wheel to zoom, live updates by server-sent events. the user opens it once and keeps it open.
3. **Three verbs:** `shape` (add grains inside a primitive, carve grains out of one, clear), `look` (the agent's eyes: counts, bounds and front / side / top density projections as text), `keep` (save the current grains under a name).
4. **rheingold feature `features/playground/`** (logic port, external adapter, tools, index) with tools `pg_shape`, `pg_look`, `pg_keep`; one `// plugin:playground` line in `plugins.ts`. The client starts the server detached when it is not running (as chess does).
5. **Next step, not in this decision's first slice:** grains to surface (density field, marching cubes) and export to Blender.
6. **Removal:** delete the plugin line, the feature folder, the package and its dependency line.

## Consequences

- The tools appear after the rheingold MCP server restarts; until then the page is driven through its HTTP API.
- Grains travel as JSON; fine up to some 100k grains, a binary transport is the change if forms grow past that.
