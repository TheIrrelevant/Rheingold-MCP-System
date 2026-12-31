/*
 * ---metadata---
 * type: app-source
 * @description: The review of a task as a pure replay of its history (ADR 0022 decisions 3 and 5): `step` takes one entry and gives the next state (phase, round, findings CR-n, submitted commits) or why the entry cannot be. A round is one accepted verdict; after ROUNDS verdicts without a pass the task is held until the user grants one more, accepts it or approves a changed plan. What a developer says of a finding is a claim until the reviewer rules on it.
 * @layer: business
 * @depends: features/gates/logic/record.ts (types), review-data.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the user's round and accept, a new approval starts new rounds (GAT-03b)
 */
import type { HistoryEntry, TaskRecord } from "./record.ts";
import { dataProblem, type CheckResult, type Commits, type Fix, type NewFinding, type Output, type ReviewData } from "./review-data.ts";

/** Verdicts without a pass before the task is held for the user. */
export const ROUNDS = 2;

/** Who is next inside review: the reviewer, the developer, or nobody before the user decides. */
export type Phase = "verdict" | "fix" | "held";
export interface Finding extends NewFinding {
  id: string;
  /** open: to be fixed. fixed and rejected: the developer's claim until `settled`. verified: the reviewer saw the fix. */
  state: "open" | "fixed" | "verified" | "rejected";
  /** Round that found it. */
  round: number;
  fix?: { repo: string; commit: string };
  rejection?: Output;
  /** Round in which the reviewer closed it. */
  settled?: number;
  /** What the reviewer said when ruling on it last. */
  note?: string;
}
/** The events that make a session a worker of the task, so it cannot review it. */
const WORK = ["start", "submit", "resubmit", "fix", "plan-changed"];

export interface ReviewState {
  phase?: Phase;
  /** Accepted verdicts of the task, over all approvals. */
  round: number;
  /** Verdicts given before the current approval. */
  before: number;
  /** The verdict without a pass that holds the task. */
  limit: number;
  findings: Finding[];
  /** The commits submitted last. */
  commits: Commits;
  /** The commits of the last verdict; a fix comes after them. */
  reviewed: Commits;
  workers: string[];
}
export const NO_REVIEW: ReviewState = { round: 0, before: 0, limit: ROUNDS, findings: [], commits: {}, reviewed: {}, workers: [] };

export const sameCommits = (a: Commits, b: Commits): boolean => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([repo, commit]) => Object.hasOwn(b, repo) && b[repo] === commit);
const ids = (findings: ReadonlyArray<{ id: string }>): string => findings.map((f) => f.id).join(", ");
export const unsettled = (findings: readonly Finding[]): Finding[] => findings.filter((f) => f.settled === undefined);

/** Every repo has its commit and a check of it, which passed unless `any` outcome will do. */
function proven(data: ReviewData, repos: readonly string[], any = false): boolean {
  const { commits = {}, checks = [] } = data;
  return Object.keys(commits).length === repos.length && checks.length === repos.length
    && repos.every((repo) => Object.hasOwn(commits, repo) && checks.some((c) => c.repo === repo && c.commit === commits[repo] && (any || c.status === "passed")));
}

function submitted(s: ReviewState, event: string, data: ReviewData, repos: readonly string[]): ReviewState | string {
  const { commits = {} } = data;
  if (!proven(data, repos)) return "a submission needs a passing check on the commit of every repo";
  // Findings carried over from an earlier plan are open on the first submission; the reviewer rules on them.
  const open = event === "resubmit" ? s.findings.filter((f) => f.state === "open") : [];
  if (open.length) return `${ids(open)} still open; answer each with gate_submit_fix first`;
  if (event === "resubmit" && s.phase === "verdict" && sameCommits(commits, s.commits)) return "these commits are already submitted and wait for the verdict";
  return { ...s, phase: "verdict", commits };
}

function answered(s: ReviewState, fixes: readonly Fix[]): ReviewState | string {
  const due = unsettled(s.findings);
  const wrong = fixes.filter((f, i) => !due.some((d) => d.id === f.id) || fixes.findIndex((o) => o.id === f.id) !== i);
  if (wrong.length) return `${ids(wrong)}: no finding that waits for an answer, or named twice`;
  const findings = s.findings.map((finding): Finding => {
    const answer = fixes.find((f) => f.id === finding.id);
    if (!answer) return finding;
    const { fix: _fix, rejection: _rejection, ...rest } = finding;
    if ("rejection" in answer) return { ...rest, state: "rejected", rejection: { command: answer.rejection.command, output: answer.rejection.output } };
    return { ...rest, state: "fixed", fix: { repo: answer.repo, commit: answer.commit } };
  });
  // Also while the verdict is awaited: the submission is withdrawn, the changed answer needs a new one (review 1 F1).
  return { ...s, phase: "fix", findings };
}

function judged(s: ReviewState, entry: HistoryEntry, data: ReviewData, repos: readonly string[]): ReviewState | string {
  const { commits = {}, rulings = [], findings: found = [] } = data;
  if (s.workers.includes(entry.by.session)) return "this session worked on the task; the verdict belongs to a reviewer session of its own";
  if (!sameCommits(commits, s.commits)) return "the verdict is about other commits than the submitted ones";
  if (entry.event === "pass" && !proven(data, repos)) return "a pass needs a passing check on the commit of every repo";
  const round = s.round + 1;
  const due = unsettled(s.findings);
  const missing = due.filter((f) => !rulings.some((r) => r.id === f.id));
  if (missing.length) return `the verdict does not rule on ${ids(missing)}`;
  // A fix can only be verified and a rejection only be accepted; both can be open again. One carried over from an earlier plan has no answer: any ruling, one that drops it with evidence.
  const wrong = rulings.filter((r, i) => !due.some((f) => f.id === r.id && (r.state === "open" || f.state === (r.state === "verified" ? "fixed" : "rejected") || (f.state === "open" && (r.state === "verified" || r.evidence !== undefined)))) || rulings.findIndex((o) => o.id === r.id) !== i);
  if (wrong.length) return `the ruling on ${ids(wrong)} does not fit what the developer answered, or is there twice`;
  if (round - s.before > 1 && found.some((f) => !f.failure)) return `round ${round - s.before} verifies the findings there are; a new one needs a failure with command and output`;
  const ruled = s.findings.map((finding): Finding => {
    const ruling = rulings.find((r) => r.id === finding.id);
    if (!ruling) return finding;
    return { ...finding, state: ruling.state, ...(ruling.state === "open" ? {} : { settled: round }), ...(ruling.evidence ? { note: ruling.evidence } : {}) };
  });
  const added = found.map(({ location, impact, evidence, failure }, i): Finding =>
    ({ id: `CR-${s.findings.length + i + 1}`, state: "open", round, location, impact, evidence, ...(failure ? { failure: { command: failure.command, output: failure.output } } : {}) }));
  const findings = [...ruled, ...added];
  const open = findings.filter((f) => f.state === "open");
  if (entry.event === "pass") return open.length ? `a pass leaves nothing open, but ${ids(open)} would be` : { ...s, phase: undefined, round, findings, reviewed: commits };
  return open.length ? { ...s, phase: round >= s.limit ? "held" : "fix", round, findings, reviewed: commits } : "a verdict without a pass names at least one open finding";
}

/** Another plan: no claim and no ruling made for the old one stands (the history keeps them), and the next submission has its own rounds. */
function renewed(s: ReviewState): ReviewState {
  const findings = s.findings.map(({ id, round, location, impact, evidence, failure }): Finding => ({ id, state: "open", round, location, impact, evidence, ...(failure ? { failure } : {}) }));
  return { ...s, phase: undefined, before: s.round, limit: s.round + ROUNDS, findings };
}

/** The state after `entry`, or why the entry cannot follow. Whether the event is legal in this phase is the move table's part. */
export function step(s: ReviewState, entry: HistoryEntry, repos: readonly string[]): ReviewState | string {
  const { event, by, review: data = {} } = entry;
  const bad = dataProblem(event, entry.review);
  if (bad) return bad;
  const now = by.kind === "agent" && WORK.includes(event) && !s.workers.includes(by.session) ? { ...s, workers: [...s.workers, by.session] } : s;
  switch (event) {
    case "submit":
    case "resubmit":
      return submitted(now, event, data, repos);
    case "fix":
      return answered(now, data.fixes ?? []);
    case "pass":
    case "revise":
      return judged(now, entry, data, repos);
    case "plan-changed":
      return renewed(now);
    case "round":
      return { ...now, phase: "fix", limit: now.round + 1 };
    case "accept":
      return sameCommits(data.commits ?? {}, now.commits) && proven(data, repos, true) ? { ...now, phase: undefined } : "an acceptance names the reviewed commits and what the check of every repo said";
    default:
      return now;
  }
}

/** Where the review of a valid record stands. */
export function reviewOf(record: Pick<TaskRecord, "history" | "repos">): ReviewState {
  const repos = record.repos.map((r) => r.path);
  return record.history.reduce<ReviewState>((state, entry) => {
    const next = step(state, entry, repos);
    return typeof next === "string" ? state : next;
  }, NO_REVIEW);
}
