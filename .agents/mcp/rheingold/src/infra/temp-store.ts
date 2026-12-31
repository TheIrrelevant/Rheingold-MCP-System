/*
 * ---metadata---
 * type: app-source
 * @description: TempStore adapter with today's locations and file names (F9): <tmp>/rheingold-session/<key>.json, <tmp>/rheingold-read/<key>.txt, keys sanitised as before; hook debug flag <tmp>/rheingold-hook-debug and log <tmp>/rheingold-hook-debug.log.
 * @layer: infra
 * @depends: node:fs, node:os, node:path, infra/atomic-file.ts, kernel/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: atomic writes and locked updates (GAT-01b)
 */
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TempArea, TempStore } from "../kernel/index.ts";
import { readText, updateLocked, writeAtomic } from "./atomic-file.ts";

const AREAS: Record<TempArea, { dir: string; ext: string }> = {
  session: { dir: "rheingold-session", ext: "json" },
  read: { dir: "rheingold-read", ext: "txt" },
  corrupt: { dir: "rheingold-session-corrupt", ext: "json" },
  state: { dir: "rheingold-state", ext: "json" },
  turn: { dir: "rheingold-turn", ext: "txt" }
};

/** Same key rule as hooks/session-gate.ts stateFile and hooks/checks.ts seenFile. */
export const safeKey = (key: string): string => key.replace(/[^A-Za-z0-9_-]/g, "_") || "unknown";

export function createTempStore(base: string = tmpdir()): TempStore {
  const file = (area: TempArea, key: string, create: boolean) => {
    const dir = join(base, AREAS[area].dir);
    if (create) mkdirSync(dir, { recursive: true });
    return join(dir, `${safeKey(key)}.${AREAS[area].ext}`);
  };
  return {
    // A missing file is no text; a file that cannot be read throws, so nobody takes it for an empty one.
    read: (area, key) => readText(file(area, key, false)),
    write: (area, key, text) => writeAtomic(file(area, key, true), text),
    // One lock per key, so a writer that hangs holds up only its own session.
    update: (area, key, change) => {
      const locks = join(base, `${AREAS[area].dir}-locks`);
      mkdirSync(locks, { recursive: true });
      updateLocked(file(area, key, true), join(locks, `${safeKey(key)}.lock`), change);
    },
    append: (area, key, text) => appendFileSync(file(area, key, true), text),
    debugOn: () => existsSync(join(base, "rheingold-hook-debug")),
    debugAppend: (line) => appendFileSync(join(base, "rheingold-hook-debug.log"), line.endsWith("\n") ? line : `${line}\n`)
  };
}
