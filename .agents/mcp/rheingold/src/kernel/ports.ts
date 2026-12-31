/*
 * ---metadata---
 * type: app-source
 * @description: System ports of the rheingold kernel (draft section 8.1): Paths, Clock, Hash, Log, Fs, TempStore, Git, Calendar, Transcript, UsageSnapshot, Pinger. Methods follow today's call sites; adapters live in src/infra. Config joined in S4; SessionPort and EditSnapshot in S7a; HostDeps in S8b; Catalog joins in its own step.
 * @layer: shared
 * @depends: layout.ts, session-view.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: Config.gates.architecture (GRL-01)
 */
import type { Layout } from "./layout.ts";
import type { RepoCheck } from "./run-command.ts";
import type { SessionView } from "./session-view.ts";

export type { ApprovedText, RepoChange, RepoState, SessionReceipt, SessionView } from "./session-view.ts";

/** Path operations and the two fixed roots; business code never imports node:path. */
export interface Paths {
  readonly root: string;
  readonly home: string;
  readonly sep: string;
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
  relative(from: string, to: string): string;
  dirname(path: string): string;
  basename(path: string, suffix?: string): string;
  /** Extension with the dot, as node:path returns it (`.ts`, or `` for none). */
  extname(path: string): string;
  isAbsolute(path: string): boolean;
}

/** The only source of "now". */
export interface Clock {
  now(): Date;
}

export interface Hash {
  /** Full lower-case hex sha1 of a text; callers slice the length they need. */
  sha1(text: string): string;
}

export interface Log {
  error(message: string, source?: string): void;
}

export interface FileStat {
  isFile: boolean;
  isDirectory: boolean;
  size: number;
  mtimeMs: number;
}

/** Workspace file access (sync, as every caller today). Storage primitive: data, external, infra and entry only. */
export interface Fs {
  exists(path: string): boolean;
  /** UTF-8 text, or undefined when the file is missing or unreadable. */
  read(path: string): string | undefined;
  write(path: string, text: string): void;
  append(path: string, text: string): void;
  mkdir(path: string): void; // creates the parents too
  /** Entry names of a folder (empty when it is missing). */
  list(path: string): string[];
  /** As `list`, but undefined for a folder that is there and cannot be listed; for callers that decide something on what is not there. */
  listStrict(path: string): string[] | undefined;
  /** Every entry below a folder as relative paths, in node's recursive readdir order (empty when it is missing). */
  listDeep(path: string): string[];
  stat(path: string): FileStat | undefined;
  realpath(path: string): string | undefined; // as the disk names it (symlinks, letter case); undefined when missing
  digest(path: string): string | undefined; // SHA-256 (hex) of the exact bytes; undefined when unreadable
}

/** Areas under the system temp folder (F9): `session` -> rheingold-session/<key>.json, `read` -> rheingold-read/<key>.txt, `corrupt` -> rheingold-session-corrupt/<key>.json, `state` / `turn` -> a host's records and prompt marks (kernel/session-key.ts). */
export type TempArea = "session" | "read" | "corrupt" | "state" | "turn";

/** Per-session runtime state that must survive between hook processes. Storage primitive. */
export interface TempStore {
  read(area: TempArea, key: string): string | undefined;
  write(area: TempArea, key: string, text: string): void;
  /** Read, change and replace as one step between processes; throws when the lock stays busy (nothing changed). */
  update(area: TempArea, key: string, change: (text: string | undefined) => string): void;
  append(area: TempArea, key: string, text: string): void;
  /** Hook payload trace: on only while `<tmp>/rheingold-hook-debug` exists. */
  debugOn(): boolean;
  debugAppend(line: string): void;
}

/** For a hook that is there: ours, ours of before (runs no kept one), an earlier one to keep as `keepAs`, or a reason to leave all alone. `dry` only checks; `stages` are all replaced. */
export interface HookRules { dry: boolean; stages: readonly string[]; keepAs: string; judge(text: string): "own" | "former" | "earlier" | { refuse: string } }

export interface Git {
  /** `git -C <repo> <args>` stdout, or undefined when git fails or takes longer than `ms`. Not trimmed. */
  run(repo: string, args: string[], ms?: number): string | undefined;
  /** Puts an executable hook where git runs it; throws with the reason when it does not, and nothing has changed then. */
  installHook(repo: string, name: string, body: string, rules?: HookRules): void;
}

export type CalendarResult = Record<string, unknown>; // as the native helper prints it (`ok`, `error`, `events`, sync counters)

/** Neither method throws. */
export interface Calendar {
  read(days: number): CalendarResult; // events of every calendar from today 00:00
  sync(calendar: string, itemsJson: string): CalendarResult; // only rheingold:<id> events of the named calendar
}

export interface Transcript {
  tail(path: string, bytes: number): string | undefined; // the last `bytes`; undefined when it is missing
  text(path: string): string | undefined; // all of it; undefined when it is missing
}

export interface UsageSnapshot {
  read(): string | undefined;
}

export interface Pinger {
  play(category: string): void; // in the background; returns at once, never throws
}

/** Session state, single owner features/session/store.ts (ADR 0007). `owner` names the writing feature and must match SESSION_OWNERS (kernel/session-owners.ts). */
export interface SessionPort {
  read(id: string): Readonly<SessionView>;
  patch<K extends keyof SessionView>(id: string, owner: string, key: K, value: SessionView[K] | ((now: SessionView[K]) => SessionView[K])): void;
}

/** Text of a file before an edit lands: undefined when the file is missing; throws when it exists but cannot be read. */
export interface EditSnapshot {
  before(path: string): string | undefined;
}

/** What the payload rewrites of the hosts (src/hosts) need from outside; built once in hook.ts from infra. */
export interface HostDeps {
  paths: Paths;
  snapshot: EditSnapshot;
  fileAt?(path: string): { real: string; id: string; link: boolean }; // infra/same-file.ts
}

/** Environment flags of F8, read once by infra/config.ts (names unchanged). */
export interface ConfigFlags {
  /** RHEINGOLD_ADVISOR_MAX_CONTEXT when it is a positive number. */
  advisorMaxContext?: number;
  noCalendar: boolean; // RHEINGOLD_NO_CALENDAR set
  usageFile?: string; // RHEINGOLD_USAGE_FILE when set
  child: boolean; // RHEINGOLD_CHILD set (spawned child)
}

/** Workspace configuration: neutral defaults in infra/config.ts, personal values only in the workspace rheingold.config.json. */
export interface Config {
  layout: Layout;
  /** How prompts and hints name the user ("the user" by default). */
  userName: string;
  /** Preset name of characters blocked in files (for example "turkish"); undefined blocks nothing. */
  blockedChars?: string;
  /** Node binary for installed git hooks: RHEINGOLD_NODE, else the config `node`, else the running node. */
  node: string;
  /** Mode id -> persona id (for example agency -> the agency lead). */
  modes: Record<string, string>;
  /** Content band role -> persona ids. */
  band: Record<string, string[]>;
  /** Brand id agency_open names as its example ("<Platform>/<Brand>"). */
  exampleBrand: string;
  /** Guideline agency_open points to when a brand has none (brand name and workspace-relative path). */
  defaultGuideline?: { brand: string; path: string };
  /** Persona id -> the name prompts use for it (for example a short nickname); missing ids use the id. */
  personaNames: Record<string, string>;
  /** Gate role -> persona ids (ADR 0022 decision 6), without it nobody holds one; repos whose new tasks need no approved ARCHITECTURE.md (ADR 0023); repo path -> its check (D2), without one no task of it is submitted; tokens of a task over which its status warns. */
  gates?: { roles: Record<string, string[]>; architecture?: { exempt: string[] }; checks?: Record<string, RepoCheck>; softTokens?: number };
  advisorName?: string; // advisor model named in the budget note; undefined keeps the note neutral
  flags: ConfigFlags;
  /** Set when the config file is missing in a workspace that needs one, or broken; defaults are then in use. */
  warning?: string;
  /** The config file is there and cannot be read; a missing one is not broken. */
  broken?: boolean;
}
