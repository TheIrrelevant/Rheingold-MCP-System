/*
 * ---metadata---
 * type: app-source
 * @description: Who may change files while a session is bound to a task (ADR 0022 decision 8, GAT-05b): inside the task's repos only a developer, while it is implementing or has findings to fix, and only while the plan has the bytes the user approved. An existing test needs the user's word for the turn, a push the end of the task. The records of the engine are closed to every session, bound or not. Decides and reads; it never moves a task.
 * @layer: business
 * @depends: kernel/types.ts, kernel/shell-globs.ts, features/gates/logic/binding.ts, moves.ts, plan-check.ts, ports.ts, record.ts, review.ts, test-files.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the files a patch names (APH-01)
 */
import { ALLOW, deny, GLOB, partsOf, reach, type SessionView, type Verdict } from "../../../kernel/index.ts";
import { bindingOf } from "./binding.ts";
import { holds } from "./moves.ts";
import { asApproved } from "./plan-check.ts";
import { CONFIG, RECORDS, type GateDeps, type Patch } from "./ports.ts";
import type { TaskRecord } from "./record.ts";
import { reviewOf, unsettled } from "./review.ts";
import { existingTest, testUnder } from "./test-files.ts";

/** What a tool call does to files, as full paths; a glob stays a glob. */
export interface Changes {
  write: string[];
  /** Written with whatever is below, as git does with a folder it is given. */
  below: string[];
  /** Gone afterwards, with everything below. */
  remove: string[];
  /** Files that leave one place for another; both ends are also in `write` and `remove`. */
  moves: Array<{ from: string[]; to: string }>;
  /** Folders that are copied or moved: their content comes to `below` when `to` is there already, else to `to`. */
  trees: Array<{ from: string; to: string; below: string }>;
  /** Words a script gets; one counts as written when something with that name is there. */
  given: string[];
  /** Given to a command that is not known to read. */
  other: string[];
  /** Files whose text comes from other files: copied, moved, or printed into them. */
  copies: Array<{ from: string[]; to: string[] }>;
  /** Patches put into a folder; without files one that cannot be read. */
  patches: Patch[];
  /** Folders a git push runs in. */
  pushes: string[];
}
export const changes = (some: Partial<Changes>): Changes => ({ write: [], below: [], remove: [], moves: [], trees: [], given: [], other: [], copies: [], patches: [], pushes: [], ...some });

interface Problem {
  reason: string;
  recover: string;
}

/** Why this persona may not change the source of the task now. */
export function sourceProblem(deps: GateDeps, record: TaskRecord, persona: string): Problem | undefined {
  const { id, gate, plan } = record;
  if (!holds(deps.roles, { kind: "agent", session: "-", persona }, "developer")) {
    return { reason: `${persona} is no developer; only a developer changes the source of a task.`, recover: "Report what you found with your gate tool; a developer changes the files." };
  }
  if (gate !== "implementing" && gate !== "review") {
    const start = gate === "approved" ? "Ask for implementing with gate_request_transition first." : `The user approves it with "approve ${id}", then ask for implementing.`;
    return { reason: `${id} is ${gate}, not implementing.`, recover: start };
  }
  const { phase, findings } = reviewOf(record);
  if (gate === "review" && phase === "held") return { reason: `${id} is held: its review rounds are spent.`, recover: "Show the user the report of gate_status and wait for their decision." };
  if (gate === "review" && !(phase === "fix" && unsettled(findings).length)) return { reason: `${id} waits for the verdict of the reviewer.`, recover: "Files change again when the review names findings." };
  // Compared here, not taken from the gate: the plan can change after the last transition (GAT-02b review 2 F11).
  if (!asApproved(deps, record)) return { reason: `${plan} is not the plan the user approved, or cannot be read.`, recover: `Put the approved plan back, or let the user approve this one with "approve ${id}".` };
  return undefined;
}

/** The verdict on the file changes of one tool call of a session. */
export function judgeChanges(deps: GateDeps, state: Pick<SessionView, "gateTask" | "persona" | "testsApproved">, made: Changes): Verdict {
  const { places } = deps;
  const named = made.patches.map((patch) => places.patched(patch));
  // One that cannot be read may change every file of its folder.
  const below = [...made.below, ...made.patches.filter((_, i) => !named[i]).map(({ folder }) => folder)];
  const write = [...made.write, ...below, ...named.flatMap((files) => files ?? []), ...made.given.filter((full) => places.exists(full))];
  /** A copied tree lands in `folder` when it has the same way down as the place it is copied to. */
  const lands = (folder: string) => made.trees.some(({ from, to, below }) => {
    const spot = places.spot(places.exists(to) ? below : to);
    return !spot.startsWith("..") && reach(spot, folder) === "above" && places.exists([from, ...folder.split("/").slice(partsOf(spot).length)].join("/"));
  });
  const closed = [...write, ...made.other].some((full) => reach(places.spot(full), RECORDS) === "inside") || made.remove.some((full) => reach(places.spot(full, true), RECORDS) !== undefined) || lands(RECORDS);
  if (closed) return deny(`Gates: ${RECORDS} holds the records of the gate engine; only the engine writes there. Read a task with gate_status. A broken record is repaired by the user.`);
  if (state.gateTask === undefined) return ALLOW;
  // What goes is the entry itself: a link, not what it leads to.
  const touched = [...write.map((full) => ({ full, gone: false })), ...made.remove.map((full) => ({ full, gone: true }))].map((t) => ({ ...t, spot: places.spot(t.full, t.gone) }));
  if (!touched.length && !made.pushes.length) return ALLOW;
  const binding = bindingOf(deps, state.gateTask);
  if (binding.kind === "free") return ALLOW;
  if (binding.kind === "held") {
    return touched.every((t) => t.spot.startsWith("../")) && !made.pushes.some((folder) => places.owner(folder)) ? ALLOW : deny(`Gates: this session works on ${binding.task}, but ${binding.reason} No file is written until that is clear. ${binding.recover}`);
  }
  const { record } = binding;
  const repos = record.repos.map((r) => r.path);
  if (record.gate === "done") return ALLOW;
  const pushed = made.pushes.map((folder) => places.owner(folder)).find((repo) => repo !== undefined && repos.includes(repo));
  if (pushed) return deny(`Gates: ${pushed} belongs to ${record.id}, which is ${record.gate}. It is pushed when the task is done: after a review that passes, or when the user accepts it.`);
  // A file, not a folder: `**/src` does not reach it, `*.json` does.
  const isConfig = (full: string, gone: boolean) => places.matches(full).some((one) => places.spot(one, gone).toLowerCase() === CONFIG) || (gone && reach(places.spot(full, true), CONFIG) === "above");
  const config = touched.some((t) => isConfig(t.full, t.gone)) || lands(CONFIG);
  if (config) return deny(`Gates: ${CONFIG} names the roles and checks that ${record.id} is judged by; a session that works on a task does not change it. Tell the user what it needs.`);
  const inTask = ({ full, spot, gone }: { full: string; spot: string; gone: boolean }) =>
    repos.includes(places.owner(full, gone) ?? "") || repos.some((repo) => (GLOB.test(spot) && reach(spot, repo) === "inside") || (gone && (reach(spot, repo) === "above" || spot.toLowerCase() === repo.toLowerCase())));
  const hit = touched.find(inTask) ?? repos.filter(lands).map((spot) => ({ spot }))[0];
  if (!hit) return ALLOW;
  const problem = sourceProblem(deps, record, state.persona ?? "This session");
  if (problem) return deny(`Gates: ${hit.spot} belongs to ${record.id}. ${problem.reason} Nothing was changed. ${problem.recover}`);
  const away = made.moves.flatMap(({ from, to }) => from.flatMap((full) => places.matches(full).map((one) => [places.owner(one, true), places.owner(to)]))).find(([a, b]) => a !== undefined && b !== undefined && a !== b && repos.includes(a) !== repos.includes(b));
  if (away) return deny(`Gates: this moves files between ${away[0]} and ${away[1]}, and only one of them belongs to ${record.id}. Nothing was changed. Copy what the task needs, or let the user widen the task.`);
  if (state.testsApproved?.includes(record.id)) return ALLOW;
  const reached = touched.filter(inTask).flatMap((t) => places.matches(t.full).flatMap((full) => {
    const spot = places.spot(full, t.gone);
    const deep = t.gone || below.includes(t.full);
    return repos.filter((repo) => places.owner(full, t.gone) === repo || (t.gone && reach(spot, repo) !== undefined)).map((repo) => ({ spot, repo, deep }));
  }));
  const trees = made.trees.map(({ from, to, below }) => ({ from, spot: places.spot(places.exists(to) ? below : to) }));
  const test = existingTest(deps, record, reached) ?? testUnder(deps, record, trees);
  return test ? deny(`Gates: ${test} is a test from before ${record.id}. Nothing was changed. Ask the user; their own message that opens with "approve tests ${record.id}" allows it for that turn. New tests need no approval.${named.includes(undefined) ? " The patch in this command cannot be read here, so it counts for every test: give it as a file that is there, \"git apply <file>\" or \"patch -p1 -i <file>\"." : ""}`) : ALLOW;
}
