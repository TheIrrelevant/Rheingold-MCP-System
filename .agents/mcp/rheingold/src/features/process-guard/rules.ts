/*
 * ---metadata---
 * type: app-source
 * @description: Hook rule of the process guard: shell commands (tool and Cursor shell hook) and code inputs that kill broadly or quit apps, and git told to skip its hooks, are denied.
 * @layer: backend
 * @depends: features/process-guard/logic.ts, kernel/hook-rule.ts, kernel/shell-command.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: every command a line runs is asked (GFU-11)
 */
import { ALLOW, innerCommands, SHELL_TOOLS, type HookRule, type Verdict } from "../../kernel/index.ts";
import { checkCode, checkCommand, checkGitHooks } from "./logic.ts";

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** One shell command, and what it hands to a shell: no broad kill, and git keeps its hooks. */
const shell = (command: string): Verdict =>
  innerCommands(command).flatMap((one) => [checkCommand(one), checkGitHooks(one)]).find((verdict) => !verdict.allow) ?? ALLOW;

export function processGuardRule(): HookRule {
  return {
    id: "process-guard",
    description: "no broad kills, app quits, shutdown or launchctl kill in shell or code; kill by PID only; git never skips its hooks",
    onPreTool: (ev) => {
      const command = text(ev.input.command);
      if (command !== undefined && SHELL_TOOLS.has(ev.tool)) return shell(command);
      const code = text(ev.input.code);
      return code !== undefined ? checkCode(code) : { allow: true };
    },
    onShell: (ev) => shell(ev.command)
  };
}
