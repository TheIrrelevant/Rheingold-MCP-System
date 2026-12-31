/*
 * ---metadata---
 * type: app-source
 * @description: Submits the UX evidence of a task (ADR 0022 decision 4): the engine opens every source itself and looks for the quote, then writes the claims with what it found, bound to the plan as it is. An unverified claim above LOW, a decision on assumptions alone or data outside the workspace is refused with the ids.
 * @layer: business
 * @depends: kernel/public-page.ts, features/gates/logic/plan-check.ts, ports.ts, quote.ts, record.ts, tasks.ts, ux-data.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a page several claims quote is opened once (GAT-04b)
 */
import type { OpenPage } from "../../../kernel/index.ts";
import { noPlan, takes } from "./plan-check.ts";
import type { GateDeps, Refusal, Result } from "./ports.ts";
import { quoteProblem } from "./quote.ts";
import type { Actor, TaskRecord } from "./record.ts";
import { append, refuse } from "./tasks.ts";
import { uxProblem, type CheckedClaim, type UxClaim, type UxDecision } from "./ux-data.ts";

export interface UxInput {
  task: string;
  revision: number;
  claims: readonly UxClaim[];
  decisions: readonly UxDecision[];
}

/** Anything with a scheme, also a malformed one: it never falls back to a file (review 1 F3). */
const isUrl = (source: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(source.trim());

/** Opens the source and looks for the quote. `refused` = data that is no file of the workspace; it stops the whole report. */
async function check(deps: GateDeps, record: TaskRecord, plan: string, input: UxClaim): Promise<{ claim: CheckedClaim; refused?: string }> {
  const { id, claim, confidence, evidence } = input;
  const plain = { id, claim, confidence };
  if (!evidence) return { claim: { ...plain, status: "assumption", reason: "it names no evidence" } };
  const { type, source, quote } = evidence;
  const assumption = (reason: string, at = source): { claim: CheckedClaim } => ({ claim: { ...plain, evidence: { type, source: at, quote }, status: "assumption", reason } });
  if (isUrl(source)) {
    if (type === "data") return { ...assumption("data is a file of the workspace"), refused: `${source} is no file of the workspace` };
    const page = await (deps.page?.(source.trim()) ?? { problem: "the engine cannot open web pages yet" });
    const why = "problem" in page ? page.problem : quoteProblem(page.text, evidence);
    return why ? assumption(why) : { claim: { ...plain, evidence: { type, source, quote }, status: "verified" } };
  }
  const file = deps.places.text(source);
  if ("problem" in file) return { ...assumption(file.problem), ...(type === "data" ? { refused: file.problem } : {}) };
  // The plan, under any name, and the engine's own records repeat what a report claims.
  if (file.path === record.plan || deps.places.digest(file.path) === plan || file.path.split("/")[0] === ".agents") return assumption(`${file.path} is no evidence for the plan`, file.path);
  const why = quoteProblem(file.text, evidence);
  return why ? assumption(why, file.path) : { claim: { ...plain, evidence: { type, source: file.path, quote }, status: "verified" } };
}

export async function submitUx(deps: GateDeps, input: UxInput, actor: Actor): Promise<Result> {
  const at = takes(deps, input.task, input.revision, "submit-ux", actor);
  if (!("record" in at)) return at;
  const { record } = at;
  const plan = deps.places.digest(record.plan);
  if (!plan) return noPlan(record);
  const { page } = deps;
  const pages = new Map<string, ReturnType<OpenPage>>();
  const once: OpenPage | undefined = page && ((url) => {
    const opened = pages.get(url) ?? page(url);
    pages.set(url, opened);
    return opened;
  });
  const checked = await Promise.all(input.claims.map((claim) => check({ ...deps, page: once }, record, plan, claim)));
  const bad = (reason: string, recover: string): Refusal => refuse("bad-evidence", `${record.id}: ${reason}.`, `${recover} Nothing was stored.`, record);
  const outside = checked.filter((c) => c.refused);
  if (outside.length) return bad(outside.map((c) => `${c.claim.id}: ${c.refused}`).join("; "), "Data evidence is an existing text file inside the workspace.");
  const ux = { plan, claims: checked.map((c) => c.claim), decisions: input.decisions.map(({ id, decision, claims }) => ({ id, decision, claims: [...claims] })) };
  const problem = uxProblem(ux);
  if (problem) return bad(problem, "Correct the evidence, or label the claim LOW so that it stands as an assumption; a decision needs at least one verified claim.");
  const late = () => (deps.places.digest(record.plan) === plan ? undefined : refuse("plan-changed", `${record.plan} changed while the evidence was checked.`, "Read the plan and submit again.", record));
  return append(deps, record.id, record.revision, { event: "submit-ux", ux }, actor, late);
}
