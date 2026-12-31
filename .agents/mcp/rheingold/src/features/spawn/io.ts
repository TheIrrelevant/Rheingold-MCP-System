/*
 * ---metadata---
 * type: app-source
 * @description: SpawnLogStore and SpawnStopStore over the Fs and Paths ports; paths are workspace-relative (layout.spawnLog / layout.spawnStop). A log failure is reported through Log and never breaks a spawn.
 * @layer: data
 * @depends: kernel/ports.ts, features/spawn/logic/ports.ts, logic/log-entry.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the months that have a log (GAT-07a)
 */
import type { Fs, Log, Paths } from "../../kernel/index.ts";
import { LOG_MARKER } from "./logic/log-entry.ts";
import type { ProviderLogStore, RouteSource, RouteSwitchLog, SpawnLogStore, SpawnStopStore } from "./logic/ports.ts";

export function createSpawnLog(fs: Fs, paths: Paths, rel: string, log: Log): SpawnLogStore {
  const file = paths.join(paths.root, rel);
  return {
    append: (head, row) => {
      try {
        if (!fs.exists(file) || !(fs.read(file) ?? "").includes(LOG_MARKER)) {
          fs.mkdir(paths.dirname(file));
          fs.append(file, head);
        }
        fs.append(file, `${row}\n`);
      } catch (error) {
        log.error(`rheingold spawn log: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
}

export function createSpawnStop(fs: Fs, paths: Paths, rel: string): SpawnStopStore {
  const file = paths.join(paths.root, rel);
  return {
    path: rel,
    exists: () => fs.exists(file),
    read: () => fs.read(file),
    write: (text) => {
      fs.mkdir(paths.dirname(file));
      fs.write(file, text);
    }
  };
}

/** Per-provider JSON-line logs under `base` (ADR 0018 point 6); a write failure is reported, never thrown. */
export function createProviderLog(fs: Fs, paths: Paths, log: Log, base = ".agents/logs/spawn"): ProviderLogStore {
  const folder = (provider: string) => paths.join(paths.root, base, provider.replace(/[^a-z0-9-]/g, ""));
  const file = (provider: string, month: string) => paths.join(folder(provider), `${month}.jsonl`);
  return {
    append: (provider, month, line) => {
      try {
        fs.mkdir(paths.dirname(file(provider, month)));
        fs.append(file(provider, month), line);
      } catch (error) {
        log.error(`rheingold provider log: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    read: (provider, month) => fs.read(file(provider, month)),
    months: (provider) => fs.list(folder(provider)).flatMap((name) => /^(\d{4}-\d{2})\.jsonl$/.exec(name)?.[1] ?? [])
  };
}

/** The route table text, read on every call so a switch applies at once (ADR 0018 point 4). */
export function createRouteSource(fs: Fs, paths: Paths, rel = ".agents/spawn-routes.md"): RouteSource {
  const file = paths.join(paths.root, rel);
  return () => (fs.exists(file) ? fs.read(file) : undefined);
}

/** Route switches as JSON lines in .agents/logs/spawn/route-switch.jsonl (ADR 0018 point 4). */
export function createRouteSwitchLog(fs: Fs, paths: Paths, log: Log, rel = ".agents/logs/spawn/route-switch.jsonl"): RouteSwitchLog {
  const file = paths.join(paths.root, rel);
  return {
    append: (line) => {
      try {
        fs.mkdir(paths.dirname(file));
        fs.append(file, line);
      } catch (error) {
        log.error(`rheingold route-switch log: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
}

/** True for a persona id with an identity.md under .agents/personas. */
export function createPersonaCheck(fs: Fs, paths: Paths): (id: string) => boolean {
  return (id) => /^[a-z0-9-]+$/.test(id) && fs.exists(paths.join(paths.root, ".agents", "personas", id, "identity.md"));
}
