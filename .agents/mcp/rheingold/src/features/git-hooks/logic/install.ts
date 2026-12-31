/*
 * ---metadata---
 * type: app-source
 * @description: The hook scripts of rheingold and their installation (REL-06, audit H4): which hook that is there already is ours, which one is kept and run first, and which one is left alone with a reason. Pure; the files are the Git port's.
 * @layer: business
 * @depends: kernel/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: only a hook entry of rheingold is ours (REL-06 review 2)
 */
import type { Git, HookRules } from "../../../kernel/index.ts";

const STAGES = ["pre-commit", "pre-push"] as const;
const HEADER = ["#!/bin/sh", "# ---metadata---", "# description: Installed by rheingold. Runs the workspace git checks.", "# ---end-metadata---"];
/** Where an earlier hook is kept: under its own name, because some hooks ask for it. */
const keepAs = (stage: string): string => `before-rheingold/${stage}`;
/** A path between double quotes of sh, as it is. */
const quoted = (path: string): string => `"${path.replace(/[\\"$`]/g, "\\$&")}"`;

/**
 * The script that runs an earlier hook and then `hookEntry git <stage>` with `node`. Both get the same arguments and the same
 * pushed refs; the first that refuses gives the exit code. Git runs no hook that is not executable, and neither does this.
 */
export function hookScript(node: string, hookEntry: string, stage: string): string {
  const check = `exec ${quoted(node)} --experimental-strip-types ${quoted(hookEntry)} git ${stage} "$(git rev-parse --show-toplevel)" "$@"`;
  const kept = ["# An earlier hook, kept in the folder beside this one, runs first.", `kept="$(dirname "$0")/${keepAs(stage)}"`];
  const steps = stage === "pre-push"
    ? ['refs="$(cat; printf x)"', 'refs="${refs%x}"', `if [ -x "$kept" ]; then printf '%s' "$refs" | "$kept" "\${@}" || exit $?; fi`, `printf '%s' "$refs" | ${check}`]
    : ['if [ -x "$kept" ]; then "$kept" "${@}" || exit $?; fi', check];
  return [...HEADER, ...kept, ...steps, ""].join("\n");
}

/** The line that runs our checks, with the paths it holds. */
const CALL = /^(?:printf '%s' "\$refs" \| )?exec "((?:[^"\\]|\\.)*)" --experimental-strip-types "((?:[^"\\]|\\.)*)" git .*$/m;

/**
 * What to do with the hook that stands where ours belongs. Ours is only what this file wrote, to the letter, for `hookEntry` or for
 * the hook entry of a rheingold that lay elsewhere; node may be any.
 */
export function judgeHook(stage: string, text: string, hookEntry: string): "own" | "former" | "earlier" | { refuse: string } {
  if (text.startsWith(HEADER.join("\n"))) {
    const [node, entry] = (CALL.exec(text)?.slice(1) ?? []).map((path) => path.replace(/\\(.)/g, "$1"));
    if (entry === hookEntry || entry?.endsWith("/mcp/rheingold/src/hook.ts")) {
      if (text === hookScript(node, entry, stage)) return "own";
      // Before REL-06, without and with the arguments of git.
      const call = `exec ${quoted(node)} --experimental-strip-types ${quoted(entry)} git ${stage} "$(git rev-parse --show-toplevel)"`;
      if ([call, `${call} "$@"`].some((line) => text === [...HEADER, line, ""].join("\n"))) return "former";
    }
    return { refuse: "the hook of rheingold was changed by hand; move the change to a hook of its own" };
  }
  if (/hook\.ts["']? git pre-/.test(text)) return { refuse: "the hook there calls the checks of rheingold already" };
  // Kept in another folder it would look for itself, or for files beside it, in the wrong place.
  if (/\$\{?0\b|BASH_SOURCE|PROGRAM_NAME|__file__|__FILE__|argv\s*\[\s*0\s*\]|process\.argv\s*\[\s*1\s*\]|import\.meta/.test(text)) return { refuse: "the hook there uses its own place, so it cannot be kept in another one; call the checks of rheingold from it by hand" };
  return "earlier";
}

/** Installs both hooks, so both call the hook entry. Both are checked before the first one changes; throws with every reason against it. */
export function installGitHooks(git: Git, repo: string, node: string, hookEntry: string): void {
  for (const dry of [true, false]) {
    const against: string[] = [];
    for (const stage of STAGES) {
      const rules: HookRules = { dry, stages: STAGES, keepAs: keepAs(stage), judge: (text) => judgeHook(stage, text, hookEntry) };
      try {
        git.installHook(repo, stage, hookScript(node, hookEntry, stage), rules);
      } catch (error) {
        against.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (against.length) throw new Error([...new Set(against)].join("\n"));
  }
}
