/*
 * ---metadata---
 * type: app-source
 * @description: Hook rule of the arch feature (ADR 0013): the per-turn architecture approval on a prompt and the `status: approved` guard on Write / Edit results, the declared-package guard on a Write that creates package.json, the design gate on source writes in a GITHUB/ repo without commits, and arch-check notes on the next prompt for .ts writes in Profile B or C packages.
 * @layer: backend
 * @depends: features/arch/logic.ts, kernel/hook-rule.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: shell lines (ADR 0013 amendment 1) (APH-01)
 */
import { ALLOW, folderOf, SHELL_TOOLS, type EditSnapshot, type HookRule, type Paths, type SessionPort } from "../../kernel/index.ts";
import { checkShell, type ShellMade } from "./logic/shell.ts";
import { checkApproval, checkNewPackage, checkNewRepo, onArchPrompt, recordTouch, touchedNotes, type ArchChecker, type ArchTree } from "./logic.ts";

export interface ArchRuleDeps {
  session: SessionPort;
  snapshot: EditSnapshot;
  paths: Paths;
  tree: ArchTree;
  checker: ArchChecker;
  userName: string;
  /** What a shell line does to files; the entry hands over the reader of the gates feature. */
  shellMade: (command: string, cwd: string) => ShellMade;
}

export function archRule(deps: ArchRuleDeps): HookRule {
  const shell = (id: string, command: unknown, cwd: string) => (typeof command === "string" ? checkShell(deps.session, deps.tree, deps.userName, id, command, deps.shellMade(command, cwd)) : ALLOW);
  return {
    id: "arch",
    description: "status: approved only in a turn where the user wrote approve architecture; a new package.json needs a declaring AGENTS.md; a repo without commits needs an approved ARCHITECTURE.md before source; arch-check findings of written .ts files on the next prompt",
    onPrompt: (ev) => {
      const approval = onArchPrompt(deps.session, deps.userName, ev.session, ev.prompt);
      const notes = touchedNotes(deps.session, deps.paths, deps.tree, deps.checker, ev.session);
      return [approval, notes].filter(Boolean).join("\n\n") || undefined;
    },
    onPreTool: (ev) => {
      if (SHELL_TOOLS.has(ev.tool)) return shell(ev.session, ev.input.command, deps.paths.resolve(ev.cwd, folderOf(ev.input)));
      if (!ev.path || (ev.tool !== "Write" && ev.tool !== "Edit")) return { allow: true };
      if (ev.tool === "Write") {
        const pkg = checkNewPackage(deps.paths, deps.tree, deps.userName, ev.path);
        if (!pkg.allow) return pkg;
      }
      const repo = checkNewRepo(deps.paths, deps.tree, deps.userName, ev.path);
      if (!repo.allow) return repo;
      const after = ev.after();
      if (after === undefined) return { allow: true };
      return checkApproval(deps.session, deps.userName, ev.session, ev.path, deps.snapshot.before(ev.path) ?? "", after);
    },
    // Cursor's own shell hook, a second layer under onPreTool.
    onShell: (ev) => shell(ev.session, ev.command, ev.cwd),
    // Only a write that every rule allowed, for a patch the whole patch (REL-04 AC2).
    onAllowed: (ev) => {
      if (ev.path && (ev.tool === "Write" || ev.tool === "Edit")) recordTouch(deps.session, deps.paths, deps.tree, ev.session, ev.path);
    }
  };
}
