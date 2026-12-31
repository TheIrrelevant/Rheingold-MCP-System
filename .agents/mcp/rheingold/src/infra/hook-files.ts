/*
 * ---metadata---
 * type: app-source
 * @description: Puts a hook script where git runs hooks for a repository (REL-06, audit H4): core.hooksPath and linked work trees included. An earlier hook gets a second name before the new one takes its place in one step, so there is no moment without a hook and nothing is ever written over a kept one. When anything stands against it, nothing changes and the reason is returned.
 * @layer: infra
 * @depends: node:fs, node:path, kernel/ports.ts, infra/same-file.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: links between hooks, access to the kept one (REL-06 review 2)
 */
import { accessSync, chmodSync, constants, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { HookRules } from "../kernel/index.ts";
import { createFileAt } from "./same-file.ts";

type Run = (folder: string, args: string[]) => string | undefined;
const real = (path: string): string => createFileAt()(path).real;
const holds = (folder: string, path: string): boolean => {
  const rel = relative(folder, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
const isThere = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const why = (error: unknown): string => (error as { code?: string }).code ?? String(error);

/** The folder git runs the hooks of `repo` from, or why none of `names` belongs there. */
function hookFolder(run: Run, repo: string, names: readonly string[]): { folder: string } | { problem: string } {
  const top = run(repo, ["rev-parse", "--show-toplevel"])?.replace(/\n$/, "");
  const common = top && run(top, ["rev-parse", "--path-format=absolute", "--git-common-dir"])?.replace(/\n$/, "");
  const path = top && run(top, ["rev-parse", "--git-path", "hooks"])?.replace(/\n$/, "");
  if (!top || !common || !path || !holds(real(top), real(repo))) return { problem: "it is no git work tree, or git cannot read it" };
  const scope = /^(\w+)\t/.exec(run(top, ["config", "--show-scope", "--get", "core.hooksPath"]) ?? "")?.[1];
  if (scope && scope !== "local" && scope !== "worktree") return { problem: `its hooks folder ${path} is set for all repositories (${scope} setting core.hooksPath)` };
  // Joined as text: "link/../hooks" leads through the link, as it does for git.
  const folder = real(isAbsolute(path) ? path : `${top}${sep}${path}`);
  const inTree = !holds(real(common), folder) && holds(real(top), folder);
  if (inTree && names.some((name) => run(top, ["check-ignore", "-q", join(folder, name)]) === undefined)) {
    return { problem: `its hooks folder ${path} is part of the repository, and the script holds paths of this machine` };
  }
  return { folder };
}

/** Where a link leads, one step; as text, so that "link/../x" goes through the link. Undefined for no link. */
function step(path: string): string | undefined {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return undefined;
  const target = readlinkSync(path);
  return isAbsolute(target) ? target : `${dirname(path)}${sep}${target}`;
}

/** True when a link reaches its file over one of `others`, which will be another file soon. */
function leadsOver(path: string, others: readonly string[]): boolean {
  let at = step(path);
  for (let steps = 0; at && steps < 40; steps++) {
    const here = join(real(dirname(at)), basename(at));
    if (others.includes(here)) return true;
    at = step(here);
  }
  return false;
}

/** A second name for a hook, open to the same users; a link gets a link to the same place. Fails when the name is taken. */
function alsoAs(path: string, kept: string): void {
  if (!isThere(dirname(kept))) {
    mkdirSync(dirname(kept));
    chmodSync(dirname(kept), statSync(dirname(path)).mode & 0o7777);
  }
  const target = step(path);
  if (target) symlinkSync(target, kept);
  else linkSync(path, kept);
}

/** Undefined = installed, or with `rules.dry` nothing stands against it; else the reason, and nothing has changed. */
export function installHook(run: Run, repo: string, name: string, body: string, rules?: HookRules, rename = renameSync): string | undefined {
  const place = hookFolder(run, repo, [name, ...(rules ? [rules.keepAs] : [])]);
  if ("problem" in place) return place.problem;
  const { folder } = place;
  const path = join(folder, name);
  const kept = rules && join(folder, rules.keepAs);
  let temp: string | undefined;
  let named = false;
  try {
    const text = isThere(path) ? readFileSync(path, "utf8") : undefined;
    const verdict = text === undefined ? "none" : rules ? rules.judge(text) : text === body ? "own" : { refuse: "there is another hook already" };
    if (typeof verdict === "object") return `${path}: ${verdict.refuse}`;
    // Only our own script says that the kept hook was one git ran.
    if (kept && verdict !== "own" && isThere(kept)) return `${path}: ${kept} is there from before, but the hook in use does not run it; join them by hand or remove the one that is not needed`;
    if (verdict === "earlier" && leadsOver(path, rules?.stages.map((stage) => join(folder, stage)) ?? [])) return `${path}: it is a link to another hook that is replaced too; give it a file of its own`;
    let there = folder;
    while (!isThere(there)) there = dirname(there);
    accessSync(there, constants.W_OK | constants.X_OK);
    if (rules?.dry) return undefined;
    mkdirSync(folder, { recursive: true });
    temp = mkdtempSync(join(folder, ".rheingold-"));
    const fresh = join(temp, name);
    writeFileSync(fresh, body, { flag: "wx" });
    chmodSync(fresh, 0o755);
    if (kept && verdict === "earlier") {
      alsoAs(path, kept);
      named = true;
      const [one, other] = [statSync(path), statSync(kept)];
      if (one.ino !== other.ino || one.dev !== other.dev || readFileSync(kept, "utf8") !== text) throw new Error("it changed meanwhile");
    }
    rename(fresh, path);
    named = false;
    return undefined;
  } catch (error) {
    return `${path} cannot be written or read (${why(error)})`;
  } finally {
    // The hook in use still stands under its own name, so its second name goes again.
    for (const left of [temp, named ? kept : undefined]) if (left) rmSync(left, { recursive: true, force: true });
    if (named && kept && dirname(kept) !== folder && readdirSync(dirname(kept)).length === 0) rmdirSync(dirname(kept));
  }
}
