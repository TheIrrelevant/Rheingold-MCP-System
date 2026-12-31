/*
 * ---metadata---
 * type: app-source
 * @description: What an entry of a review carries (commits, checks, findings, rulings, fixes) and the check of its form, for tool input and stored records alike. What it means for the review is in review.ts.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, moved out of review.ts; checks that did not run, accept (GAT-03b)
 */
/** Repo path of the record -> full commit id. */
export type Commits = Readonly<Record<string, string>>;
/** What ran and what it printed. */
export interface Output {
  command: string;
  output: string;
}
export interface CheckResult extends Output {
  repo: string;
  commit: string;
  /** not-run only on an accept: the output says why, and there may be no command. */
  status: "passed" | "failed" | "not-run";
}
export interface NewFinding {
  location: string;
  impact: string;
  evidence: string;
  /** A failing check or a reproducible failure; from round 2 no new finding counts without it. */
  failure?: Output;
}
/** The reviewer on a finding the developer answered: the fix is verified, the rejection is accepted, or it is open again (with evidence). */
export interface Ruling {
  id: string;
  state: "verified" | "rejected" | "open";
  evidence?: string;
}
/** The developer on one finding: the commit that fixes it, or the command and output that refute it. */
export type Fix = { id: string; repo: string; commit: string } | { id: string; rejection: Output };

/** What an entry of the review carries; each event has exactly the keys of BRINGS. */
export interface ReviewData {
  commits?: Commits;
  checks?: readonly CheckResult[];
  findings?: readonly NewFinding[];
  rulings?: readonly Ruling[];
  fixes?: readonly Fix[];
}
const BRINGS: Readonly<Record<string, ReadonlyArray<keyof ReviewData>>> = {
  submit: ["checks", "commits"],
  resubmit: ["checks", "commits"],
  pass: ["checks", "commits", "rulings"],
  revise: ["commits", "findings", "rulings"],
  fix: ["fixes"],
  accept: ["checks", "commits"]
};
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
export const isCommit = (v: unknown): v is string => typeof v === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);
const has = (v: unknown, ...keys: string[]): v is Record<string, unknown> => isObject(v) && keys.every((key) => isText(v[key]));
const list = (v: unknown, one: (item: unknown) => boolean): boolean => Array.isArray(v) && v.every(one);
const SHAPE: Record<keyof ReviewData, (v: unknown) => boolean> = {
  commits: (v) => isObject(v) && Object.values(v).every(isCommit),
  checks: (v) => list(v, (c) => has(c, "repo") && isCommit(c.commit) && typeof c.output === "string" && (c.status === "not-run" ? typeof c.command === "string" : isText(c.command) && (c.status === "passed" || c.status === "failed"))),
  findings: (v) => list(v, (f) => has(f, "location", "impact", "evidence") && (f.failure === undefined || has(f.failure, "command", "output"))),
  rulings: (v) => list(v, (r) => has(r, "id") && (r.evidence === undefined || isText(r.evidence)) && (r.state === "open" ? isText(r.evidence) : r.state === "verified" || r.state === "rejected")),
  fixes: (v) => list(v, (f) => has(f, "id") && ("rejection" in f ? has(f.rejection, "command", "output") && !("commit" in f) : has(f, "repo") && isCommit(f.commit))) && (v as unknown[]).length > 0
};
const NEEDS: Record<keyof ReviewData, string> = {
  commits: "one full commit id per repo",
  checks: "one check result per repo",
  findings: "location, impact and evidence of every new finding (a failure with command and output)",
  rulings: "a ruling as verified, rejected or open, open with its evidence",
  fixes: "for every finding either the commit that fixes it, or the command and output that refute it"
};

/** Why `data` is not what an entry of this event carries, or undefined. */
export function dataProblem(event: string, data: unknown): string | undefined {
  if (!Object.hasOwn(BRINGS, event)) return data === undefined ? undefined : `${event} carries no review data`;
  const keys = BRINGS[event];
  if (!isObject(data) || Object.keys(data).filter((key) => data[key] !== undefined).sort().join() !== keys.join()) return `${event} takes exactly ${keys.join(", ")}`;
  const bad = keys.find((key) => !SHAPE[key](data[key]));
  return bad && `${event} needs ${NEEDS[bad]}`;
}
