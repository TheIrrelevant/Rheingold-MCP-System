/*
 * ---metadata---
 * type: app-source
 * @description: MCP tools gate_open, gate_status, gate_request_transition, gate_submit_ux, gate_submit_review and gate_submit_fix (ADR 0022 D3), one registration. The caller names its session; persona and model come from the hook's record of it, never from the input, and that record has to hold this very call. An accepted write binds the session to the task. No tool sets a gate. Not in TOOL_GROUPS before the cutover (gate-engine-00.md).
 * @layer: backend
 * @depends: @modelcontextprotocol/sdk, zod, kernel/tool-result.ts, features/gates/logic/binding.ts, features/gates/logic/brief.ts, features/gates/logic/caller.ts, features/gates/logic/tasks.ts, features/gates/logic/requests.ts, features/gates/logic/reviews.ts, features/gates/logic/screen.ts, features/gates/logic/ux.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: gate_submit_ux takes the screen check (GRL-03)
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { jsonResult } from "../../kernel/index.ts";
import { bind, switchProblem } from "./logic/binding.ts";
import { brief, told } from "./logic/brief.ts";
import type { Caller, GateCall } from "./logic/caller.ts";
import type { GateDeps, Refusal } from "./logic/ports.ts";
import type { Actor } from "./logic/record.ts";
import { requestMove } from "./logic/requests.ts";
import { submitFix, submitReview } from "./logic/reviews.ts";
import { submitScreen } from "./logic/screen.ts";
import { openTask, refuse } from "./logic/tasks.ts";
import { fullStatus } from "./logic/test-diff.ts";
import { submitUx } from "./logic/ux.ts";

export interface GateToolDeps {
  gates: GateDeps;
  /**
   * Who makes this call; `problem` = not certain, so nothing is written. Wired with provenCaller, which also gives the
   * session record (`port`) the task is bound in; without one, as in the test kits, nothing is bound.
   */
  session: (id: string, call: GateCall) => Caller;
  /** Milliseconds a call waits for a check that runs before it answers check-running; PATIENCE without it. */
  patience?: number;
}

/** Below the time a host gives a tool call; a longer check is asked for again. */
const PATIENCE = 30_000;

const reply = (body: { ok: boolean }) => (body.ok ? jsonResult(body) : { ...jsonResult(body), isError: true });
const SESSION = z.string().describe("This session's own id.");
const TASK = z.string().describe("The step id, such as EDT-06.");
const REVISION = z.number().int().describe("The revision from gate_status.");
const FINDING = z.string().describe("The finding, such as CR-1.");
const OUTPUT = z.object({ command: z.string().max(2000), output: z.string().max(8000) });

export function registerGateTools(server: McpServer, deps: GateToolDeps): void {
  const { patience = PATIENCE } = deps;
  /** The last write of each session: a second one waits, so it sees the task the first one bound. */
  const turns = new Map<string, Promise<unknown>>();
  const inTurn = async <T>(session: string, run: () => Promise<T>): Promise<T> => {
    const mine = (turns.get(session) ?? Promise.resolve()).then(run);
    const settled = mine.catch(() => undefined);
    turns.set(session, settled);
    await settled;
    if (turns.get(session) === settled) turns.delete(session);
    return mine;
  };

  const as = async (tool: string, input: GateCall["input"] & { task: string; session: string }, run: (actor: Actor) => { ok: boolean } | Promise<{ ok: boolean }>) => {
    const { task, session } = input;
    const { persona, model, problem, recover, port } = deps.session(session, { tool, input });
    if (problem || !persona) {
      const unknown: Refusal = { ok: false, code: "not-allowed", reason: problem ?? "This session has no persona on record.", recover: recover ?? "Call session_begin and persona_select, then repeat the call with this session's id." };
      return reply(unknown);
    }
    return inTurn(session, async () => {
      const other = port && switchProblem(deps.gates, port.read(session).gateTask, session, task);
      if (other) return reply(other);
      const ask = () => run({ kind: "agent", session, persona, ...(model ? { model } : {}) });
      /** The call was proven for this persona; the user can name another one while it is in the queue or waits. */
      const stranger = () => {
        const now = port?.read(session);
        return now && now.persona !== persona ? refuse("not-allowed", `This session was ${persona} when it asked and is ${now.persona ?? "nobody"} now.`, "Nothing was counted. The persona that may do it asks again.") : undefined;
      };
      const end = Date.now() + patience;
      let out = stranger() ?? (await ask());
      for (let pause = 100; "code" in out && out.code === "check-running" && Date.now() < end; pause = Math.min(pause * 2, 1000)) {
        await new Promise((done) => setTimeout(done, Math.min(pause, Math.max(0, end - Date.now()))));
        out = stranger() ?? (await ask());
      }
      const unbound = out.ok && port ? bind(deps.gates, port, session, task) : undefined;
      const body = unbound ? { ...out, warning: unbound } : out;
      return reply(told(body));
    });
  };

  server.tool(
    "gate_open",
    "Open a task of the gate engine (only a team lead, config gates.roles.planner), or select one that is open (a developer, also a done one; a reviewer before the review starts): the same inputs return its record, others are refused. The plan file has to exist, every repo has to be a git repository in the workspace, and a new task on a repo below GITHUB/ needs its approved ARCHITECTURE.md.",
    {
      task: TASK,
      plan: z.string().describe("Workspace path of the step file."),
      repos: z.array(z.string()).describe("Workspace paths of the git repositories the task changes."),
      ui: z.boolean().describe("True when the task changes a user interface; it then needs UX evidence before the approval and a check of the built screen before the verdict."),
      session: SESSION
    },
    async (input) => as("gate_open", input, (actor) => openTask(deps.gates, { id: input.task, plan: input.plan, repos: input.repos, ui: input.ui }, actor))
  );

  server.tool(
    "gate_status",
    "Read a task (every other gate tool answers yes or no in a few lines): gate, revision, plan, repos, approval, findings, round, budget (tokens of its spawned children and a warning over the soft limit, which stops nothing; usage partial or unknown = it used more than the number says; null = not tracked), history, the UX evidence of a UI task, in review the submitted commits, who is next and the last check of the built screen, and the allowed actions with who takes them. escalated: the review rounds are spent; show the user the report (verdicts, commits, checks, the ids of the settled and unsettled findings, which are in task.findings) and wait for their decision. changedTests: tests from before the task that the submitted commits change or remove; look at each. Changes nothing.",
    { task: TASK },
    async ({ task }) => reply(brief(fullStatus(deps.gates, task)))
  );

  server.tool(
    "gate_request_transition",
    "Ask for the next gate of a task. The engine decides: to \"implementing\" a developer comes when the plan is still the one the user approved; the current commits become the base; to \"review\" when every repo passes its check, also again after the findings were answered. A check that takes longer than this call goes on: check-running means repeat the same call later. A refusal says why and what leads on. The user alone approves, in an own message.",
    {
      task: TASK,
      to: z.string().describe("The gate asked for, such as implementing."),
      revision: REVISION,
      session: SESSION
    },
    async ({ task, to, revision, session }) => as("gate_request_transition", { task, to, revision, session }, (actor) => requestMove(deps.gates, { task, to, revision }, actor))
  );

  server.tool(
    "gate_submit_ux",
    "One of two reports of the ux role on a UI task. Before the approval (claims, decisions): the UX report for the plan as it is now. The engine opens every source itself and looks for the quote. A claim it cannot verify stands only as an assumption labelled LOW; MEDIUM and HIGH need verified evidence, and every design decision at least one verified claim. A refusal names the ids and stores nothing. Submitting again replaces the report. In review (commits, screens): the built screen on the submitted commits, every decision of the approved report once, met or not, with a file outside the repos written after the submission. No verdict is taken before it, no pass while a decision is unmet; it spends no round.",
    {
      task: TASK,
      revision: REVISION,
      claims: z.array(z.object({
        id: z.string().max(20).describe("Such as UX1."),
        claim: z.string().max(2000),
        confidence: z.enum(["LOW", "MEDIUM", "HIGH"]),
        evidence: z.object({
          type: z.enum(["data", "published"]).describe("data: usage, analytics or test data in a workspace file. published: a study, guideline or report."),
          source: z.string().max(2000).describe("Workspace path; for published also a public URL."),
          quote: z.string().max(4000).describe("data: one or more whole lines of the file. published: verbatim, at least a sentence part of 20 letters.")
        }).optional()
      })).max(40).optional(),
      decisions: z.array(z.object({ id: z.string().max(20).describe("Such as D1."), decision: z.string().max(2000), claims: z.array(z.string().max(20)).describe("Ids of the claims it rests on.") })).max(40).optional().describe("Every design decision of the plan that the report carries."),
      commits: z.record(z.string(), z.string()).optional().describe("Only in review: the commits that were looked at, as review.commits of gate_status names them."),
      screens: z.array(z.object({ decision: z.string().max(20), met: z.boolean(), seen: z.string().max(4000), file: z.string().max(2000).describe("Workspace file that shows it, such as a screenshot.") })).max(40).optional().describe("Only in review: the built screen against every design decision of the approved report."),
      session: SESSION
    },
    async ({ session, ...input }) => as("gate_submit_ux", { ...input, session }, (actor) => {
      const { claims = [], decisions = [], commits, screens = [], ...at } = input;
      if (!commits && !screens.length) return submitUx(deps.gates, { ...at, claims, decisions }, actor);
      if (claims.length || decisions.length) return refuse("bad-evidence", "Claims and screens are two reports: claims before the approval, screens in the review.", "Send one of them. Nothing was stored.");
      return submitScreen(deps.gates, { ...at, commits: commits ?? {}, screens }, actor);
    })
  );

  server.tool(
    "gate_submit_review",
    "Give the verdict on the submitted commits, in a reviewer session that did no work on the task. A UI task first needs the check of its built screen (no-screen until then). pass: every finding is settled, nothing is new, and the check passes again (check-running: repeat the same call later); the task is done. revise: at least one finding is open. Every finding the developer answered needs a ruling. From round 2 a new finding needs a failure with command and output. A refused verdict spends no round.",
    {
      task: TASK,
      revision: REVISION,
      verdict: z.enum(["pass", "revise"]),
      commits: z.record(z.string(), z.string()).describe("Repo path -> full commit id that was reviewed, as review.commits of gate_status names them."),
      findings: z.array(z.object({ location: z.string().max(500).describe("File and lines, such as src/a.ts:30-50; without a line only what is missing altogether."), impact: z.string().max(4000).describe("What goes wrong, in one or two sentences."), evidence: z.string().max(8000).describe("The shortest that shows it."), failure: OUTPUT.optional() })).default([]).describe("New findings; the engine gives the ids."),
      rulings: z.array(z.object({ id: FINDING, state: z.enum(["verified", "rejected", "open"]), evidence: z.string().max(8000).optional() })).default([]).describe("verified: the fix is right. rejected: the developer's rejection is right. open: neither, with evidence."),
      session: SESSION
    },
    async ({ session, ...input }) => as("gate_submit_review", { ...input, session }, (actor) => submitReview(deps.gates, input, actor))
  );

  server.tool(
    "gate_submit_fix",
    "Answer findings of a review (developer): with the commit that fixes the finding, or with the command and output that refute it. The answer is a claim until the reviewer rules on it; changed while the verdict is awaited, it withdraws the submission. When every finding is answered, ask for \"review\" with gate_request_transition.",
    {
      task: TASK,
      revision: REVISION,
      fixes: z.array(z.object({ id: FINDING, commit: z.string().optional(), rejection: OUTPUT.optional() })),
      session: SESSION
    },
    async ({ session, ...input }) => as("gate_submit_fix", { ...input, session }, (actor) => submitFix(deps.gates, input, actor))
  );
}
