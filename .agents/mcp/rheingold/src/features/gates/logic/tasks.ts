/*
 * ---metadata---
 * type: app-source
 * @description: Use cases on task records (ADR 0022 decisions 2 and 3): openTask creates one record per task id, only for a team lead and only on an approved architecture (identical inputs select it, others are refused), taskStatus reads it with its allowed actions, append adds one legal move to its history when the caller still knows the current revision. Refusals say why and what to do; nothing is written on a refusal, and a broken record is never overwritten.
 * @layer: business
 * @depends: features/gates/logic/design.ts, record.ts, moves.ts, ports.ts, report.ts, review.ts, review-data.ts, screen-data.ts, ux-data.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the screen check (GRL-03)
 */
import { designProblem } from "./design.ts";
import { holds, movesFrom, type Move } from "./moves.ts";
import type { GateDeps, GateStore, Place, Refusal, Result } from "./ports.ts";
import { parseRecord, recordProblem, taskId, type Actor, type HistoryEntry, type TaskRecord } from "./record.ts";
import { outcomeOf, type Outcome } from "./report.ts";
import { reviewOf, step, type Phase } from "./review.ts";
import type { Commits, ReviewData } from "./review-data.ts";
import { screenOf, type ScreenData } from "./screen-data.ts";
import { uxOf, type UxData } from "./ux-data.ts";

export interface OpenInput {
  id: string;
  plan: string;
  repos: readonly string[];
  ui: boolean;
}

/** One change of a record: a move of the table and what it needs. Nothing else of a record can be changed; author and times are the engine's. */
export interface Change {
  event: string;
  sha256?: string;
  /** Repo path of the record -> commit. */
  bases?: Readonly<Record<string, string>>;
  review?: ReviewData;
  ux?: UxData;
  screen?: ScreenData;
}

/** The fields the move adds, or why the change does not bring exactly what the move needs. */
function effect(now: TaskRecord, move: Move, change: Change, actor: Actor, entry: HistoryEntry): Partial<TaskRecord> | string {
  const given = (["sha256", "bases", "review", "ux", "screen"] as const).filter((key) => change[key] !== undefined);
  if (given.join() !== (move.needs ?? "")) return `${move.event} takes ${move.needs ?? "no data"}, not ${given.join(" and ") || "nothing"}`;
  if (change.ux !== undefined || change.screen !== undefined) return {};
  if (change.sha256 !== undefined) return { approval: { sha256: change.sha256, at: entry.at } };
  if (change.bases === undefined) {
    const next = step(reviewOf(now), entry, now.repos.map((r) => r.path));
    return typeof next === "string" ? next : { round: next.round, findings: next.findings, ...(move.event === "plan-changed" ? { approval: undefined } : {}) };
  }
  const { bases } = change;
  const lost = now.repos.filter((r) => !Object.hasOwn(bases, r.path)).map((r) => r.path);
  if (lost.length || Object.keys(bases).length !== now.repos.length) return `the bases have to name exactly the repos ${paths(now)}`;
  return { author: actor, repos: now.repos.map(({ path, base }) => ({ path, base: base ?? bases[path] })) };
}

export const refuse = (code: Refusal["code"], reason: string, recover: string, at?: TaskRecord): Refusal =>
  ({ ok: false, code, reason, recover, ...(at ? { revision: at.revision, gate: at.gate } : {}) });

const badId = (id: string) => refuse("bad-id", `${JSON.stringify(id)} is no task id.`, "Use the step id: letters, a dash, digits and at most one letter, such as EDT-06. A prefix the approval reader takes for a question (WHY, HOW, MI) cannot be approved.");
const broken = (store: GateStore, id: string, problem: string) =>
  refuse("broken-record", `The record of ${id} cannot be used: ${problem}. It was left as it is.`, `Stop work on ${id} and tell the user: ${store.file(id)} has to be repaired or moved away by hand.`);
const text = (record: TaskRecord): string => `${JSON.stringify(record, null, 2)}\n`;

/** Runs `change` on the stored record inside the lock. A result with `next` is checked and written, any other writes nothing. */
function update<T extends object>(store: GateStore, id: string, change: (now: TaskRecord | undefined) => Refusal | { next?: TaskRecord; result: Result<T> }): Result<T> {
  let out: Result<T> | undefined;
  try {
    store.update(id, (stored) => {
      const parsed = stored === undefined ? undefined : parseRecord(stored, id);
      if (parsed && "problem" in parsed) {
        out = broken(store, id, parsed.problem);
        return undefined;
      }
      const done = change(parsed?.record);
      if ("code" in done) {
        out = done;
        return undefined;
      }
      const problem = done.next && recordProblem(done.next, id);
      out = problem ? refuse("illegal-move", `The change of ${id} is incomplete: ${problem}.`, "Repeat the request with what is missing.", parsed?.record) : done.result;
      return done.next && !problem ? text(done.next) : undefined;
    });
  } catch (error) {
    return refuse("store", `The record of ${id} could not be updated: ${error instanceof Error ? error.message : String(error)}`, "Nothing was written. Repeat the call; if it stays so, tell the user.");
  }
  return out ?? refuse("store", `The record of ${id} was not reached.`, "Repeat the call.");
}

/** For messages only; two different repo lists can read the same. */
const paths = (record: TaskRecord): string => record.repos.map((r) => r.path).join(", ");
const sameRepos = (record: TaskRecord, repos: ReadonlyArray<{ path: string }>): boolean =>
  record.repos.length === repos.length && record.repos.every((r, i) => r.path === repos[i].path);

export function openTask(deps: GateDeps, input: OpenInput, actor: Actor): Result<{ record: TaskRecord; created: boolean }> {
  const id = taskId(input.id);
  if (!id) return badId(input.id);
  const opens = holds(deps.roles, actor, "planner");
  const leads = (Object.hasOwn(deps.roles, "planner") ? deps.roles.planner : []).join(" or ") || "nobody";
  const stranger = refuse("not-allowed", `${actor.kind === "agent" ? actor.persona : "The user"} opens no plan; a team lead does: ${leads} (rheingold.config.json gates.roles.planner).`, `${id} is not open. Let a lead write the step file and open it in a session of its own; then select it with the same inputs.`);
  // A developer and a reviewer only select a task that is open; read first, so a refusal leaves nothing behind.
  const works = holds(deps.roles, actor, "developer");
  const selects = !opens && (works || holds(deps.roles, actor, "reviewer")) && taskStatus(deps, id);
  if (!opens && (!selects || (!selects.ok && selects.code === "unknown-task"))) return stranger;
  const plan = deps.places.plan(input.plan);
  if ("problem" in plan) return refuse("no-plan", `The plan ${plan.problem}.`, "Write the step file first, then open the task with its workspace path.");
  const places: Place[] = input.repos.map((repo) => deps.places.repo(repo));
  const lost = places.find((place) => "problem" in place);
  if (places.length === 0 || lost) {
    return refuse("no-repo", lost && "problem" in lost ? `The repo ${lost.problem}.` : `${id} names no repo.`, "Name the git repositories the task changes; a folder without git cannot be gated.");
  }
  const repos = [...new Set(places.flatMap((place) => ("path" in place ? [place.path] : [])))].sort().map((path) => ({ path }));
  return update<{ record: TaskRecord; created: boolean }>(deps.store, id, (now) => {
    if (now) {
      const same = now.plan === plan.path && now.ui === input.ui && sameRepos(now, repos);
      if (same && !opens && !works && now.gate === "done") return refuse("illegal-move", `${id} is done; there is nothing left to review.`, "Read it with gate_status.", now);
      if (same) return { result: { ok: true, record: now, created: false } };
      return refuse("conflict", `${id} is already open with plan ${now.plan}, repos ${paths(now)}, ui ${now.ui}.`, "Continue with those inputs, or open a new task id.", now);
    }
    if (!opens) return stranger;
    const undesigned = designProblem(deps, id, repos.map((r) => r.path));
    if (undesigned) return refuse("no-architecture", undesigned.reason, undesigned.recover);
    const history = [{ revision: 1, at: deps.clock.now().toISOString(), event: "open", to: "planned" as const, by: actor }];
    const record: TaskRecord = { schema: 1, id, revision: 1, gate: "planned", ui: input.ui, plan: plan.path, repos, round: 0, findings: [], history };
    return { next: record, result: { ok: true, record, created: true } };
  });
}

/**
 * Adds the move `change.event` when the record still stands at revision `expected`; of two callers that read the same one,
 * the second gets the conflict. `check` runs last, under the lock, for what lies outside the record.
 */
export function append(deps: Pick<GateDeps, "store" | "clock" | "roles">, task: string, expected: number, change: Change, actor: Actor, check?: () => Refusal | undefined): Result {
  const id = taskId(task);
  if (!id) return badId(task);
  return update(deps.store, id, (now) => {
    if (!now) return refuse("unknown-task", `${id} is not open.`, "Open it with its plan and repos first.");
    if (now.revision !== expected) {
      return refuse("stale", `${id} moved on: revision ${now.revision}, not ${expected}.`, "Read its status again and decide from there.", now);
    }
    const moves = movesFrom(now).filter((m) => m.event === change.event);
    const move = moves.find((m) => holds(deps.roles, actor, m.by));
    if (!moves.length) return refuse("illegal-move", `${id} is ${now.gate}; ${JSON.stringify(change.event)} is no move from there.`, `Allowed now: ${movesFrom(now).map((m) => `${m.event} (${m.by})`).join(", ") || "nothing"}.`, now);
    if (!move) return refuse("not-allowed", `${change.event} of ${id} belongs to: ${moves[0].by}.`, `Leave it to the ${moves[0].by}.`, now);
    const revision = now.revision + 1;
    const entry: HistoryEntry = { revision, at: deps.clock.now().toISOString(), event: move.event, from: now.gate, to: move.to, by: actor, ...(change.review ? { review: change.review } : {}), ...(change.ux ? { ux: change.ux } : {}), ...(change.screen ? { screen: change.screen } : {}) };
    const added = effect(now, move, change, actor, entry);
    if (typeof added === "string") return refuse(change.review ? "bad-review" : "illegal-move", `${id}: ${added}.`, change.review ? "Nothing was counted. Correct it and repeat the call." : "Repeat the request with exactly that.", now);
    const late = check?.();
    if (late) return late;
    const record: TaskRecord = { ...now, ...added, revision, gate: move.to, history: [...now.history, entry] };
    return { next: record, result: { ok: true, record } };
  });
}

/** Held or accepted tasks come with the report for the user. */
export interface TaskStatus extends Outcome {
  task: TaskRecord;
  /** The moves that lead on, each with who takes it and its tool; only the user's while held and none after done. */
  actions: Array<Pick<Move, "event" | "to" | "by" | "via">>;
  /** Only in review: who is next (held = the user decides) and the commits a verdict is about. */
  review?: { phase: Phase; commits: Commits };
  /** Only of a task with a user interface, while it stands for the current plan of the record. */
  ux?: UxData;
  /** Only in review of a task with a user interface: the last check of the built screen, with its commits. */
  screen?: ScreenData;
  /** null = not tracked yet (GAT-07). */
  budget: TaskRecord["budget"] | null;
}

/** Reads a task; binds and changes nothing. */
export function taskStatus(deps: Pick<GateDeps, "store">, task: string): Result<TaskStatus> {
  const id = taskId(task);
  if (!id) return badId(task);
  let stored: string | undefined;
  try {
    stored = deps.store.read(id);
  } catch (error) {
    return broken(deps.store, id, error instanceof Error ? error.message : String(error));
  }
  if (stored === undefined) return refuse("unknown-task", `${id} is not open.`, "Open it with its plan and repos first.");
  const parsed = parseRecord(stored, id);
  if ("problem" in parsed) return broken(deps.store, id, parsed.problem);
  const { record } = parsed;
  const { phase, commits } = reviewOf(record);
  const actions = movesFrom(record).filter((m) => !m.engine).map(({ event, to, by, via }) => ({ event, to, by, ...(via ? { via } : {}) }));
  const ux = uxOf(record);
  const screen = phase && screenOf(record);
  return { ok: true, task: record, actions, ...(ux ? { ux } : {}), ...(screen ? { screen } : {}), ...(phase ? { review: { phase, commits } } : {}), ...outcomeOf(record), budget: record.budget ?? null };
}
