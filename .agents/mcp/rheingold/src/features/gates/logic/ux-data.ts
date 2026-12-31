/*
 * ---metadata---
 * type: app-source
 * @description: The UX evidence of a task (ADR 0022 decision 4): claims with their confidence and source, the design decisions that rest on them, and the plan bytes they were written for. uxProblem holds the rules for tool input and stored records alike: what is not verified is an assumption, labelled LOW, and no decision rests on assumptions alone.
 * @layer: business
 * @depends: features/gates/logic/record.ts (types), review-data.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-04a)
 */
import type { TaskRecord } from "./record.ts";
import { isObject, isText } from "./review-data.ts";

export interface Evidence {
  /** data: real usage, analytics or test data in a workspace file, quoted by whole lines. published: a study, guideline or report, quoted verbatim. */
  type: "data" | "published";
  /** Workspace path, or for published also a public URL. */
  source: string;
  quote: string;
}
export interface UxClaim {
  id: string;
  claim: string;
  confidence: "LOW" | "MEDIUM" | "HIGH";
  evidence?: Evidence;
}
/** A claim after the engine looked for its quote; `reason` says why it is only an assumption. */
export interface CheckedClaim extends UxClaim {
  status: "verified" | "assumption";
  reason?: string;
}
export interface UxDecision {
  id: string;
  decision: string;
  /** Ids of the claims it rests on. */
  claims: readonly string[];
}
export interface UxData {
  /** SHA-256 of the plan the evidence was written for. */
  plan: string;
  claims: readonly CheckedClaim[];
  decisions: readonly UxDecision[];
}

const LEVELS: readonly unknown[] = ["LOW", "MEDIUM", "HIGH"];
const isEvidence = (v: unknown): boolean => isObject(v) && (v.type === "data" || v.type === "published") && isText(v.source) && isText(v.quote);
const isClaim = (v: unknown): v is CheckedClaim =>
  isObject(v) && isText(v.id) && isText(v.claim) && LEVELS.includes(v.confidence) && (v.evidence === undefined || isEvidence(v.evidence))
  && (v.status === "verified" ? v.evidence !== undefined && v.reason === undefined : v.status === "assumption" && isText(v.reason));
const isDecision = (v: unknown): v is UxDecision => isObject(v) && isText(v.id) && isText(v.decision) && Array.isArray(v.claims) && v.claims.length > 0 && v.claims.every(isText);
const twice = (list: ReadonlyArray<{ id: string }>): string[] => list.filter((a, i) => list.findIndex((b) => b.id === a.id) !== i).map((a) => a.id);

/** Why this is no UX evidence a task can pass its gate with, or undefined. */
export function uxProblem(data: unknown): string | undefined {
  if (!isObject(data) || typeof data.plan !== "string" || !/^[0-9a-f]{64}$/.test(data.plan)) return "UX evidence names the plan it was written for";
  const { claims, decisions } = data;
  if (!Array.isArray(claims) || !claims.length || !claims.every(isClaim)) return "every claim needs an id, its text, a confidence of LOW, MEDIUM or HIGH, and its evidence with type, source and quote";
  if (!Array.isArray(decisions) || !decisions.length || !decisions.every(isDecision)) return "name every design decision with an id, its text and the ids of the claims it rests on";
  const double = [...twice(claims), ...twice(decisions)];
  if (double.length) return `${double.join(", ")} used twice`;
  const loose = claims.filter((c) => c.status === "assumption" && c.confidence !== "LOW");
  if (loose.length) return `${loose.map((c) => `${c.id} (${c.confidence}): ${c.reason}`).join("; ")}. A claim that is not verified carries LOW only`;
  const unknown = decisions.filter((d) => d.claims.some((id) => !claims.some((c) => c.id === id)));
  if (unknown.length) return `${unknown.map((d) => d.id).join(", ")} rests on a claim that is not in the report`;
  const bare = decisions.filter((d) => !d.claims.some((id) => claims.some((c) => c.id === id && c.status === "verified")));
  if (bare.length) return `no verified claim carries ${bare.map((d) => `${d.id} (it rests on ${d.claims.join(", ")})`).join("; ")}`;
  return undefined;
}

/** The evidence that stands: the last submission, unless the plan was found changed after it. */
export function uxOf(record: Pick<TaskRecord, "history">): UxData | undefined {
  return record.history.filter((e) => e.event === "submit-ux" || e.event === "plan-changed").at(-1)?.ux;
}
