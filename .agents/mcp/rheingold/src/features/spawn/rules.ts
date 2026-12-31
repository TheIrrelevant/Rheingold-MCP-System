/*
 * ---metadata---
 * type: app-source
 * @description: Hook rules of the spawn feature. spawn-budget: an Agent / Task start is denied over the weekly budget or without readable usage, otherwise remembered; SubagentStop writes the spawn log row. spawn-guard (ADR 0017 rule 6, ADR 0018 points 4 and 7): shell spawns of every shell tool go through spawn_agent, no logins or printed keys, child-only tool limits, the route table changes only by the user's switch sentence (logged).
 * @layer: backend
 * @depends: features/spawn/logic/watch.ts, features/spawn/logic/route.ts, features/spawn/logic/guard.ts, features/spawn/logic/child.ts, kernel/hook-rule.ts, kernel/ports.ts, kernel/shell-place.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: no guard for Pi, the program is gone (PIR-02)
 */
import { baseName, folderOf, innerCommands, SHELL_TOOLS, type Clock, type HookRule, type Paths, type SessionPort, type ShellPlace, type ToolEvent, type Verdict } from "../../kernel/index.ts";
import { childShellVerdict, childToolVerdict } from "./logic/child.ts";
import { checkRouteEdit, commandedSwitch, credentialCommand, credentialReason, ROUTE_FILE, routeShellVerdict, switchLine } from "./logic/guard.ts";
import type { RouteSource, RouteSwitchLog } from "./logic/ports.ts";
import { shellSpawn, shellSpawnReason } from "./logic/route.ts";
import { AGENT_TOOLS, onAgentSpawn, onSubagentStop, type WatchDeps } from "./logic/watch.ts";

export function spawnBudgetRule(deps: WatchDeps, clock: Clock): HookRule {
  return {
    id: "spawn-budget",
    description: "sub-agents denied at 90% weekly or unreadable usage; every run logged",
    // Shell spawns (ADR 0017 rule 6, ADR 0018 point 7) are judged by spawn-guard for every shell tool.
    onPreTool: (ev) => (AGENT_TOOLS.has(ev.tool) ? onAgentSpawn(deps, ev.session, ev.input, clock.now().getTime()) : { allow: true }),
    onSubagentStop: (ev) => {
      const at = clock.now();
      onSubagentStop(deps, ev.session, ev.agentType, ev.transcript, at.getTime(), at);
    }
  };
}

export interface GuardDeps {
  session: SessionPort;
  /** RHEINGOLD_CHILD set for this hook process (agy has no disallow flag; the env marks its child runs). */
  child: boolean;
  routes: RouteSource;
  /** With them and the full path of the route table a glob that takes it is seen. */
  paths?: Paths;
  table?: string;
  switchLog: RouteSwitchLog;
}

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Spawns, logins and the commits of a child, for one command. */
function ownVerdict(command: string, child: boolean): Verdict {
  const own = childShellVerdict(command, child);
  if (!own.allow) return own;
  const spawned = shellSpawn(command);
  if (spawned) return { allow: false, reason: shellSpawnReason(spawned) };
  const credential = credentialCommand(command);
  return credential ? { allow: false, reason: credentialReason(credential) } : { allow: true };
}

/** Shell checks shared by PreToolUse (every shell tool) and Cursor beforeShellExecution; what the command hands to a shell is asked too. */
const shellVerdict = (command: string, child: boolean, place?: ShellPlace): Verdict =>
  innerCommands(command).map((one) => ownVerdict(one, child)).find((verdict) => !verdict.allow) ?? routeShellVerdict(command, place);

export function spawnGuardRule(deps: GuardDeps, clock: Clock): HookRule {
  const isChild = (id: string) => deps.child || deps.session.read(id).child === true;
  const placeOf = (cwd: string, input = {}): ShellPlace | undefined => deps.paths && deps.table !== undefined ? { paths: deps.paths, folders: [deps.paths.resolve(cwd, folderOf(input))], files: () => [deps.table as string] } : undefined;
  const routeEdit = (ev: ToolEvent) =>
    EDIT_TOOLS.has(ev.tool) && ev.path && baseName(ev.path).toLowerCase() === ROUTE_FILE
      ? checkRouteEdit(ev.path, deps.routes(), ev.after(), deps.session.read(ev.session).routeSwitch, isChild(ev.session))
      : undefined;
  return {
    id: "spawn-guard",
    description: "shell agy -p / claude -p / codex exec go through spawn_agent; no logins or printed keys; a child cannot spawn, resume, commit, push, write handoffs or end the session; the route table changes only in a turn where the user names family and route",
    onPrompt: (ev) => {
      const found = isChild(ev.session) ? undefined : commandedSwitch(ev.prompt);
      const had = deps.session.read(ev.session).routeSwitch;
      if (found || had) deps.session.patch(ev.session, "spawn", "routeSwitch", found);
      return found ? `Route switch open for this turn: ${found.family} -> ${found.route}. Only that row of .agents/spawn-routes.md may change, with Edit / Write; the switch is logged.` : undefined;
    },
    onPreTool: (ev) => {
      const child = childToolVerdict(ev.tool, isChild(ev.session), ev.input);
      if (!child.allow) return child;
      if (SHELL_TOOLS.has(ev.tool) && typeof ev.input.command === "string") return shellVerdict(ev.input.command, isChild(ev.session), placeOf(ev.cwd, ev.input));
      const edit = routeEdit(ev);
      return edit && !edit.allow ? { allow: false, reason: edit.reason ?? "Route table edit refused." } : { allow: true };
    },
    onShell: (ev) => shellVerdict(ev.command, isChild(ev.session), placeOf(ev.cwd)),
    onAllowed: (ev) => {
      const edit = routeEdit(ev);
      const approved = deps.session.read(ev.session).routeSwitch;
      if (edit?.allow && edit.old && approved) deps.switchLog.append(switchLine(clock.now(), ev.session, ev.host, approved, edit));
    }
  };
}
