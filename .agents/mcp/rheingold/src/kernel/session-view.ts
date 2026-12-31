/*
 * ---metadata---
 * type: app-source
 * @description: SessionView, the stored state of one session, with the repository notes in it (RepoState, RepoChange). Types only; each key's writer is in kernel/session-owners.ts, its runtime check in features/session/logic/shape.ts.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: ApprovedText (REL-11a)
 */

/** Tips of the branches and HEAD, and changed files of a repository, each with a print of its content. */
export type RepoState = { tips: string[]; files: Record<string, string> };
/** A session's changes in it: tips before the first one, open files (print before the first change and after the last), own commits, files that may be its own. */
export type RepoChange = { tips: string[]; files: Record<string, { first: string; last: string }>; commits: string[]; unsure?: string[] };

/** A lesson or handoff note this session saved, with its file, as the hook saw it (REL-07). */
export type SessionReceipt = { kind: "lesson" | "handoff"; project: string; item?: string; file: string };

/** One approved post: brand and month as its path names them, and a print of its text. */
export type ApprovedText = { place: string; post: string; print: string };

/** Per-session state (shape of hooks/session-gate.ts GateState, unchanged until S10b). */
export interface SessionView {
  persona?: string;
  firstPrompt?: string;
  touched?: string[]; // git repositories this session changed
  changes?: Record<string, RepoChange>; // per touched repository (REL-04)
  /** As it was before the running tools: written files by path, repositories of shell commands. */
  watch?: { files?: Record<string, { repo: string; name: string; state: RepoState }>; repos?: Record<string, { state: RepoState; calls: string[] }> };
  /** Session-end protocol started, how often Stop was blocked, and whether session_end passed. */
  ending?: boolean;
  stopBlocks?: number;
  ended?: boolean;
  leftOpen?: string[]; // what Stop last found open in this attempt; empty = confirmed as closed (REL-07)
  receipts?: SessionReceipt[]; // what session_end judges by (REL-07)
  /** A spawned child (persona marker in its prompt): the session-end protocol belongs to the parent. */
  child?: boolean;
  profileUnlocked?: boolean; // "profile unlock", for the current turn only
  archApproved?: boolean; // "approve architecture", for the current turn only (ADR 0013)
  /** .ts files written in Profile B packages since the last prompt; the next prompt gets their arch-check findings (ADR 0013, 12d-4). */
  archTouched?: string[];
  generateApproved?: boolean; // "go generate", for the current turn only (ADR 0014)
  /** Route switch the user's own prompt named this turn, family and route (ADR 0018 point 4). */
  routeSwitch?: { family: "Claude" | "GPT" | "Gemini"; route: string };
  /** Content-band posts (normalized ids) the user approved with "approve P03" in the current turn (ADR 0014). */
  approvedPosts?: string[];
  approvedTexts?: ApprovedText[]; // the posts among them that mean one text at master (REL-11)
  personaAsked?: string[]; // personas the user named in the current prompt (REL-02)
  begun?: { provider: string; model: string }; // what session_begin was called with (REL-02)
  turn?: string; // the prompt the permissions above were given in; they count only while it is the current one
  /** Persona mode (agency, creative): the mode persona replaced `previousPersona` until the mode's off trigger. */
  mode?: string;
  previousPersona?: string;
  pendingSpawns?: Array<{ type: string; model: string; task: string; before: string; at: number }>; // Claude sub-agents not yet stopped, for the spawn log
  /** The gate task this session works on, its id only; all else is read from the task record. Losing it silently would lift its rules (GAT-05a). */
  gateTask?: string;
  /** Prints of the gate calls the hooks let through and the server has not taken yet; each proves one call of this session (GAT-05a). */
  gateCalls?: string[];
  gateSeen?: boolean; // the task records were read once for a task this session lost (GAT-05c)
  testsApproved?: string[]; // tasks whose existing tests the user opened with "approve tests EDT-06", for the current turn only
}
