/*
 * ---metadata---
 * type: app-source
 * @description: Writes while rheingold.config.json is there but cannot be read (GFU-06): the guards then watch the default folders, so nobody can tell which ones of this workspace are guarded, and only the config itself and .agents are written. Pure over Paths and the reader of shell writes.
 * @layer: business
 * @depends: kernel/ports.ts, kernel/names.ts, kernel/shell-command.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-06)
 */
import { ALLOW, deny, FILE_WRITES, folderOf, SHELL_TOOLS, type ToolEvent, type Verdict } from "../../../kernel/index.ts";
import type { BrokenConfig } from "./ports.ts";

const OPEN_FOLDER = ".agents";

/** Whether the workspace may lose or change this path now. */
function closed({ paths, file }: BrokenConfig, path: string, gone: boolean): boolean {
  const [root, target] = [paths.root, path].map((one) => paths.resolve(one).toLowerCase());
  const within = (folder: string) => target === folder || target.startsWith(`${folder}/`);
  // Removing a folder above takes the workspace along.
  if (!within(root)) return gone && root.startsWith(target === "/" ? target : `${target}/`);
  // Without the file the defaults count as right, so it is repaired, not removed.
  // A copy onto it is also read as one into a folder of that name.
  if (within(`${root}/${file.toLowerCase()}`)) return gone;
  return !within(`${root}/${OPEN_FOLDER}`);
}

const refusal = ({ file, fault }: BrokenConfig, what: string): Verdict =>
  deny(`Config: ${what} was not changed. ${fault}, so nobody can tell which folders of this workspace are guarded. Until it is repaired only ${file} and ${OPEN_FOLDER} are written: repair it with Edit, or tell the user.`);

export function brokenShellVerdict(deps: BrokenConfig, command: string, cwd: string): Verdict {
  const made = deps.shellWrites(command, cwd);
  const hit = made.written.find((path) => closed(deps, path, false)) ?? made.removed.find((path) => closed(deps, path, true));
  return hit === undefined ? ALLOW : refusal(deps, hit);
}

export function brokenToolVerdict(deps: BrokenConfig, ev: ToolEvent): Verdict {
  const { command, notebook_path: notebook } = ev.input;
  if (SHELL_TOOLS.has(ev.tool)) return typeof command === "string" ? brokenShellVerdict(deps, command, deps.paths.resolve(ev.cwd, folderOf(ev.input))) : ALLOW;
  if (!FILE_WRITES.test(ev.tool)) return ALLOW;
  const path = ev.path ?? (typeof notebook === "string" ? deps.paths.resolve(ev.cwd, notebook) : undefined);
  return path !== undefined && !closed(deps, path, /^delete/i.test(ev.tool)) ? ALLOW : refusal(deps, path ?? `the file ${ev.tool} does not name`);
}
