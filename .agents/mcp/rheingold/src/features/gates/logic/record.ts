/*
 * ---metadata---
 * type: app-source
 * @description: The gate record of one task (ADR 0022 decision 2): its types, the task id, and the invariants every stored record keeps. The history is append-only and leads: revision is its length, gate is where its last entry ends. A text that breaks an invariant is a broken record, never a missing one.
 * @layer: business
 * @depends: kernel/approval.ts, features/gates/logic/moves.ts, review.ts, review-data.ts, screen-data.ts, ux-data.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the screen check in the history (GRL-03)
 */
import { approvalTargets } from "../../../kernel/index.ts";
import { movesAt } from "./moves.ts";
import { NO_REVIEW, step, type Finding, type ReviewState } from "./review.ts";
import { isCommit, isObject, isText, type ReviewData } from "./review-data.ts";
import { screenProblem, type ScreenData } from "./screen-data.ts";
import { uxOf, uxProblem, type UxData } from "./ux-data.ts";

export const GATES = ["planned", "ux", "approved", "implementing", "review", "done"] as const;
export type Gate = (typeof GATES)[number];

/** Who acts: the user in an own prompt, or an agent session with its persona. Resolved by the caller from the hook's record, never from tool input. */
export type Actor = { kind: "user"; session: string } | { kind: "agent"; session: string; persona: string; model?: string };

export interface HistoryEntry {
  revision: number;
  at: string;
  event: string;
  /** Missing on the opening entry only. */
  from?: Gate;
  to: Gate;
  by: Actor;
  /** Only on the events of a review: commits, checks, findings, rulings or fixes. */
  review?: ReviewData;
  /** Only on submit-ux. */
  ux?: UxData;
  /** Only on check-screen. */
  screen?: ScreenData;
}

export interface TaskRecord {
  schema: 1;
  id: string;
  revision: number;
  gate: Gate;
  ui: boolean;
  /** Workspace-relative. */
  plan: string;
  /** Git top levels, workspace-relative, sorted; `base` is the commit pinned at the first start; a later start keeps it, so no commit of the task escapes the review. */
  repos: Array<{ path: string; base?: string }>;
  /** The session that implements the task: who started it last; the history names all. */
  author?: Actor;
  /** SHA-256 of the exact plan bytes the user approved. */
  approval?: { sha256: string; at: string };
  /** Accepted verdicts; like the findings the replay of the history. */
  round: number;
  findings: Finding[];
  /** Written by nothing: the tokens come from the spawn logs, the limit from the config (logic/budget.ts). */
  budget?: { tokens: number; limit?: number };
  history: HistoryEntry[];
}

/**
 * The canonical id ("gat-02a" -> GAT-02A), a safe file name; undefined for anything else. The engine's limits (12 letters,
 * 4 digits) are narrower than the approval reader's, and an id the reader cannot approve (WHY-01 reads as a question) is none.
 */
export function taskId(text: string): string | undefined {
  const typed = text.trim();
  // Checked as typed: the upper case of a sharp s is SS, of a dotless i it is I (review 2 F10).
  if (!/^[A-Za-z]{2,12}-[0-9]{1,4}[A-Za-z]?$/.test(typed)) return undefined;
  const id = typed.toUpperCase();
  const targets = approvalTargets(`approve ${id}`);
  return targets.length === 1 && targets[0] === id ? id : undefined;
}

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isGate = (v: unknown): v is Gate => (GATES as readonly unknown[]).includes(v);
const isActor = (v: unknown): v is Actor => isObject(v) && isText(v.session) && (v.kind === "user" || (v.kind === "agent" && isText(v.persona) && (v.model === undefined || isText(v.model))));
/** Workspace-relative in canonical form, so it cannot lead out. */
const isLocal = (v: unknown): v is string => isText(v) && v.split("/").every((part) => part !== "" && part !== "." && part !== "..");
const isRepo = (v: unknown): boolean => isObject(v) && (isLocal(v.path) || v.path === ".") && (v.base === undefined || isCommit(v.base));

/** The review state the history leads to, or why it is not one a task can have taken: opened by an agent, then only moves of the table by the user or an agent as it says. */
function replay(history: unknown, revision: unknown, gate: unknown, ui: boolean, repos: readonly string[]): ReviewState | string {
  if (!Array.isArray(history) || history.length === 0) return "it has no history";
  let last: Gate | undefined;
  let state = NO_REVIEW;
  for (const [i, e] of history.entries()) {
    if (!isObject(e) || !isText(e.at) || !isText(e.event) || !isGate(e.to) || !isActor(e.by)) return `history entry ${i + 1} is incomplete`;
    if (e.revision !== i + 1 || e.from !== last) return `history entry ${i + 1} does not follow the one before`;
    const { event, to, by } = e;
    const legal = last === undefined
      ? event === "open" && to === "planned" && by.kind === "agent"
      : movesAt(last, ui, state).some((m) => m.event === event && m.to === to && (m.by === "user") === (by.kind === "user"));
    if (!legal) return `history entry ${i + 1} is no legal move`;
    const evidence = event === "submit-ux" ? uxProblem(e.ux) : e.ux === undefined ? undefined : `${event} carries no UX evidence`;
    if (evidence) return `history entry ${i + 1}: ${evidence}`;
    const screen = event === "check-screen" ? screenProblem(e.screen, (uxOf({ history: history.slice(0, i) as HistoryEntry[] })?.decisions ?? []).map((d) => d.id), state.commits) : e.screen === undefined ? undefined : `${event} carries no screen check`;
    if (screen) return `history entry ${i + 1}: ${screen}`;
    const next = step(state, e as unknown as HistoryEntry, repos);
    if (typeof next === "string") return `history entry ${i + 1}: ${next}`;
    state = next;
    last = to;
  }
  if (revision !== history.length || gate !== last) return "gate or revision differ from the history";
  return state;
}

const sameActor = (a: Actor, b: Actor): boolean =>
  a.kind === b.kind && a.session === b.session && (a.kind === "user" || (b.kind === "agent" && a.persona === b.persona && a.model === b.model));

/** Why `value` is no valid record of task `id`, or undefined. Checked on every read and before every write. */
export function recordProblem(value: unknown, id: string): string | undefined {
  if (!isObject(value)) return "it is no JSON object";
  if (value.schema !== 1) return `its schema is ${JSON.stringify(value.schema)}, this engine reads 1`;
  if (value.id !== id) return `it names task ${JSON.stringify(value.id)}`;
  if (typeof value.ui !== "boolean" || !isLocal(value.plan) || !isCount(value.round)) return "ui, plan or round is missing";
  const { repos, findings, approval, author, budget } = value;
  if (!Array.isArray(repos) || repos.length === 0 || !repos.every(isRepo)) return "its repos are missing or invalid";
  if (repos.some((r, i) => i > 0 && !(repos[i - 1].path < r.path))) return "its repos are not sorted or repeat";
  if (author !== undefined && !isActor(author)) return "its author is invalid";
  if (budget !== undefined && !(isObject(budget) && isCount(budget.tokens) && (budget.limit === undefined || isCount(budget.limit)))) return "its budget is invalid";
  if (approval !== undefined && !(isObject(approval) && isText(approval.at) && typeof approval.sha256 === "string" && /^[0-9a-f]{64}$/.test(approval.sha256))) return "its approval is invalid";
  const review = replay(value.history, value.revision, value.gate, value.ui, repos.map((r) => r.path));
  if (typeof review === "string") return review;
  if (value.round !== review.round || JSON.stringify(findings) !== JSON.stringify(review.findings)) return "its round or findings differ from the history";
  // The approval stands from its gate on; author and base commits from the first start, also when a changed plan sent the task back.
  const reached = (gate: Gate) => GATES.indexOf(value.gate as Gate) >= GATES.indexOf(gate);
  if (reached("approved") !== (approval !== undefined)) return `its approval does not fit the gate ${value.gate as string}`;
  if (value.ui && approval && uxOf({ history: value.history as HistoryEntry[] })?.plan !== approval.sha256) return "its UX evidence was written for another plan than the approved one";
  const started = (value.history as HistoryEntry[]).some((e) => e.event === "start");
  const based = repos.filter((r) => r.base !== undefined).length;
  if (started !== (author !== undefined) || based !== (started ? repos.length : 0)) return "its author or base commits do not fit its history";
  // Both were written with their history entry and say what it says (review 2 F12).
  const latest = (event: string) => (value.history as HistoryEntry[]).filter((e) => e.event === event).at(-1);
  if (approval && approval.at !== latest("approve")?.at) return "its approval has another time than the history";
  const start = latest("start");
  if (author && !(start && sameActor(author, start.by))) return "its author is not who started it in the history";
  return undefined;
}

/** The record in `text`, or why it is broken. */
export function parseRecord(text: string, id: string): { record: TaskRecord } | { problem: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { problem: "it is no valid JSON" };
  }
  const problem = recordProblem(value, id);
  return problem ? { problem } : { record: value as TaskRecord };
}
