/*
 * ---metadata---
 * type: app-source
 * @description: Hook rule of the gates feature: "approve EDT-06" at the start of the user's own message approves that task with the plan as it is now, "round EDT-06" grants a held task one more review round and "accept EDT-06" closes it as an exception (ADR 0022 decisions 1 and 3); never in a child. Not in HOOK_RULES before the cutover (gate-engine-00.md); the hook side of the proof that a gate call comes from its session, and the write rule for the files a tool names and a shell command changes (GAT-05b).
 * @layer: backend
 * @depends: kernel/approval.ts, kernel/hook-rule.ts, features/gates/logic/requests.ts, features/gates/logic/resolve.ts, features/gates/logic/caller.ts, features/gates/logic/recover.ts, features/gates/logic/shell-writes.ts, features/gates/logic/tasks.ts, features/gates/logic/write-rule.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the approval says whether there is a user interface (GRL-03)
 */
import { ALLOW, approvalTargets, commandTargets, deny, FILE_WRITES, folderOf, gateCall, NO_SESSION, openingCommand, SHELL_TOOLS, type Hash, type HookRule, type Paths, type SessionPort, type SessionView, type ToolEvent, type Verdict } from "../../kernel/index.ts";
import { dropCalls, noteCall } from "./logic/caller.ts";
import { anyGateCall, bindChild, childCall, spawnCall, spawnVerdict } from "./logic/child.ts";
import type { GateDeps } from "./logic/ports.ts";
import { taskId } from "./logic/record.ts";
import { lostTask } from "./logic/recover.ts";
import { approveTask } from "./logic/requests.ts";
import { resolveTask } from "./logic/resolve.ts";
import { shellChanges } from "./logic/shell-writes.ts";
import { append, taskStatus } from "./logic/tasks.ts";
import { changes, judgeChanges } from "./logic/write-rule.ts";

/** The user's decision on a held task: one message, one task, and nothing else in it. */
function decide(deps: GateDeps, prompt: string, session: string): string | undefined {
  for (const verb of ["round", "accept"] as const) {
    const named = commandTargets(prompt, verb);
    const [id] = named.filter((target) => taskId(target) === target);
    // "round 2" and "accept P03" name no task.
    if (!id) continue;
    if (named.length > 1) return `Gates: nothing was decided: "${verb}" names one task, not ${named.join(", ")}.`;
    const out = resolveTask(deps, id, verb, { kind: "user", session });
    if (!out.ok) return `Gates: ${id} stays as it was: ${out.reason} ${out.recover}`;
    if (verb === "round") return `Gates: ${id} has exactly one more review round (revision ${out.record.revision}); the developer answers the open findings first.`;
    const checks = (out.record.history.at(-1)?.review?.checks ?? []).map((c) => `${c.repo} ${c.status}${c.status === "not-run" ? ` (${c.output})` : ""}`).join(", ");
    const open = out.record.findings.filter((f) => f.settled === undefined).map((f) => f.id).join(", ");
    return `Gates: ${id} is done as an exception the user accepted, not by a pass (revision ${out.record.revision}). Not settled: ${open}. Checks: ${checks}.`;
  }
  const more = openingCommand(prompt, /(?:round|accept|approve tests) [a-z]{2,12}-\d{1,4}[a-z]?\b/)?.match[0];
  return more && `Gates: nothing was decided. "${more}" counts only as the whole message; the user sends it alone.`;
}

/** The file a tool names, when it is one that writes files; "" when it names none. */
function fileOf(ev: ToolEvent, paths: Paths): string | undefined {
  if (!FILE_WRITES.test(ev.tool)) return undefined;
  const notebook = ev.input.notebook_path;
  return ev.path ?? (typeof notebook === "string" ? paths.resolve(ev.cwd, notebook) : "");
}

/** The session records, the hash of the call prints and the paths of a write; what a spawned child was started for, by its prompt and by the spawn logs. */
export interface Proof {
  session: SessionPort;
  hash: Hash;
  paths: Paths;
  childTask?: (prompt: string) => string | undefined;
  startedFor?: (agentId: string) => string | undefined;
}

/** Without `proof` (test kits) the rule only reads the user's decisions, proves no call and judges no write. */
export function gatesRule(deps: GateDeps, child = false, proof?: Proof): HookRule {
  const session = proof?.session;
  /** A bound session whose write cannot be judged is refused; for a free one the engine reports the fault and goes on (ADR 0005). */
  const judge = (state: Readonly<SessionView>, check: (state: Readonly<SessionView>) => Verdict): Verdict => {
    try {
      return check(state);
    } catch (error) {
      if (state.gateTask === undefined) throw error;
      return deny(`Gates: this write could not be checked against ${state.gateTask} (${error instanceof Error ? error.message : String(error)}). Nothing was changed. Tell the user.`);
    }
  };
  /** Once per session record: a session that was bound and no longer knows it is bound again. Returns what to tell it; a note that cannot be read is asked for again. */
  const recovered = (id: string): string | undefined => {
    if (!session || id === NO_SESSION) return undefined;
    const { gateTask, gateSeen } = session.read(id);
    if (gateTask !== undefined || gateSeen) return undefined;
    const lost = lostTask(deps, id);
    if (lost && "problem" in lost) return `Gates: this session was bound to a task, and its record cannot be read (${lost.problem}). It changes no file until it can; tell the user.`;
    if (lost) session.patch(id, "gates", "gateTask", lost.task);
    session.patch(id, "gates", "gateSeen", true);
    return lost && `Gates: the record of this session was lost; it works on ${lost.task} again, and the rules of that task hold. Read gate_status before you go on.`;
  };
  /** "approve tests EDT-06": existing tests of that task are open for this prompt, and the task remembers it. */
  const openTests = (prompt: string, id: string): string | undefined => {
    const named = commandTargets(prompt, "approve tests").filter((target) => taskId(target) === target);
    if (!session || !named.length) return undefined;
    const lines = named.map((task) => {
      const status = taskStatus(deps, task);
      const out = status.ok ? append(deps, task, status.task.revision, { event: "allow-tests" }, { kind: "user", session: id }) : status;
      if (!out.ok) return `the existing tests of ${task} stay closed: ${out.reason} ${out.recover}`;
      session.patch(id, "gates", "testsApproved", (now) => [...(now ?? []), task]);
      return `the existing tests of ${task} may be changed until the user's next message (revision ${out.record.revision}).`;
    });
    return `Gates: ${lines.join("\n")}`;
  };
  const shell = (id: string, command: string, cwd: string): Verdict => {
    if (!proof) return ALLOW;
    const made = shellChanges(proof.paths, command, cwd);
    const acts = made.write.length || made.remove.length || made.given.length || made.pushes.length;
    const lost = acts ? recovered(id) : undefined;
    return lost ? deny(`${lost} Nothing was changed; repeat the call if the task allows it.`) : judge(proof.session.read(id), (state) => judgeChanges(deps, state, made));
  };
  return {
    id: "gates",
    description: "a task of the gate engine is approved only by the user's own message that opens with approve <task>, for the plan as it is then; a held one only the user continues (round <task>) or closes (accept <task>), each as the whole message; a gate tool acts only for the session that calls it, a session bound to a task changes its repos only as a developer who implements or fixes findings of the approved plan, changes existing tests only in a turn the user opened with approve tests <task>, and pushes only a done task; it starts children only for its task, and they read it and submit a verdict or UX evidence, no more; nobody writes the engine's records",
    onPrompt: (ev) => {
      if (session) dropCalls(session, ev.session);
      const lost = recovered(ev.session);
      // Post ids (P03) are the content band's.
      if (child || ev.state().child) {
        const task = child ? proof?.childTask?.(ev.prompt) : undefined;
        return [lost, session && task && bindChild(deps, session, ev.session, task)].filter(Boolean).join("\n") || undefined;
      }
      const ids = approvalTargets(ev.prompt).filter((id) => taskId(id) === id);
      const lines = ids.map((id) => {
        const out = approveTask(deps, id, { kind: "user", session: ev.session });
        return out.ok ? `${id} is approved for ${out.record.plan} as it is now (revision ${out.record.revision}), ${out.record.ui ? "with" : "without"} a user interface.` : `${id} was not approved: ${out.reason} ${out.recover}`;
      });
      const said = lines.length ? `Gates: ${lines.join("\n")}` : openTests(ev.prompt, ev.session) ?? decide(deps, ev.prompt, ev.session);
      return [lost, said].filter(Boolean).join("\n") || undefined;
    },
    onPreTool: (ev) => {
      // Before a gate call too: it could bind the session to another task and overwrite what is left of the lost one.
      const [call, spawns] = [gateCall(ev.tool), spawnCall(ev.tool)];
      const lostBefore = (call || spawns) && recovered(ev.session);
      if (lostBefore) return deny(`${lostBefore} Nothing was changed; repeat the call if it is about that task.`);
      const any = anyGateCall(ev.tool);
      if (session && any && (child || session.read(ev.session).child)) return childCall(session.read(ev.session), any, ev.input);
      if (session && spawns) return judge(session.read(ev.session), (state) => spawnVerdict(deps, state, spawns, ev.input, proof?.startedFor));
      const command = ev.input.command;
      if (proof && SHELL_TOOLS.has(ev.tool)) return typeof command === "string" ? shell(ev.session, command, proof.paths.resolve(ev.cwd, folderOf(ev.input))) : ALLOW;
      const file = proof && fileOf(ev, proof.paths);
      if (!session || file === undefined) return ALLOW;
      const lost = recovered(ev.session);
      if (lost) return deny(`${lost} Nothing was changed; repeat the call if the task allows it.`);
      return judge(session.read(ev.session), (state) => {
        if (file) return judgeChanges(deps, state, changes(/^delete/i.test(ev.tool) ? { remove: [file] } : { write: [file] }));
        return state.gateTask === undefined ? ALLOW : deny(`Gates: ${ev.tool} names no file, so it cannot be checked against ${state.gateTask}. Name the file.`);
      });
    },
    // Cursor's own shell hook, a second layer under onPreTool.
    onShell: (ev) => (proof ? shell(ev.session, ev.command, ev.cwd) : ALLOW),
    // Under the session the host names, whatever id the call claims: the server looks under the claimed one.
    onAllowed: (ev) => {
      const tool = gateCall(ev.tool);
      if (proof && tool) noteCall(proof.session, proof.hash, ev.session, { tool, input: ev.input });
    }
  };
}
