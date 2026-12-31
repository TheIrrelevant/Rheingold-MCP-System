/*
 * ---metadata---
 * type: app-source
 * @description: Ports the session rules own: ChildMarker (the spawn persona marker in a child's prompt, implemented over @rheingold/spawn in features/session/external.ts) and the session deps bags for the gate and the end protocol.
 * @layer: business
 * @depends: kernel/ports.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: BrokenConfig (GFU-06)
 */
import type { Git, Paths, SessionPort } from "../../../kernel/index.ts";

/** Reads the persona marker a spawned child carries in its prompt. */
export interface ChildMarker {
  parse(prompt: string): string | undefined;
  /** The task and the model its spawner started it with; absent on fakes (GAT-07b). */
  run?(prompt: string): { task: string; model: string } | undefined;
}

export interface GateDeps {
  session: SessionPort;
  marker: ChildMarker;
  /** True for a persona id with an identity.md. */
  personaExists(id: string): boolean;
  /** Personas a text names as whole words (id, display name, nickname); without it a switch is not checked. */
  personasNamed?(text: string): string[];
  userName: string;
  /** The name of the workspace folder, as Cursor puts it into the names of the servers. */
  folder?: string;
  /** RHEINGOLD_CHILD set for this hook process: a spawned child gets no session protocol at SessionStart (agy). */
  child?: boolean;
}

export interface EndDeps {
  session: SessionPort;
  git: Git;
  paths: Paths;
  /** True when a file exists. */
  exists(path: string): boolean;
  /** A print of the content of a file; undefined when there is none. `cheap`: from size and time only, marked with "~". */
  print?(path: string, cheap: boolean): string | undefined;
  /** The file of this lesson of the project; undefined when it is not there (REL-07). */
  lessonOf?(project: string, lesson: string): string | undefined;
  /** The handoff note of this project and item when this session wrote it; undefined otherwise (REL-07). */
  noteOf?(project: string, item: string, session: string): string | undefined;
  /** Milliseconds, for the time budget of an event; without it there is none. */
  now?(): number;
  userName: string;
}

/** A workspace config that is there and cannot be read (GFU-06). */
export interface BrokenConfig {
  paths: Paths;
  /** The config file, relative to the root. */
  file: string;
  /** What is wrong with it. */
  fault: string;
  /** The full paths a shell command writes and those it removes. */
  shellWrites(command: string, cwd: string): { written: readonly string[]; removed: readonly string[] };
}
