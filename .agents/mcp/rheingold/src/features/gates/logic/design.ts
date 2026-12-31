/*
 * ---metadata---
 * type: app-source
 * @description: The architecture gate (ADR 0023): a task on a repo below GITHUB/ opens only when its ARCHITECTURE.md is there and approved; repos the config exempts are not asked.
 * @layer: business
 * @depends: features/gates/logic/ports.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GRL-01)
 */
import type { GateDeps } from "./ports.ts";

/** Folder of the projects, and the file each of them starts with (RULE.md 8). */
const PROJECTS = "GITHUB/";
const DESIGN = "ARCHITECTURE.md";

/** Why no task opens on these repos yet: the first one whose architecture is missing or not approved. */
export function designProblem(deps: Pick<GateDeps, "places" | "design">, id: string, repos: readonly string[]): { reason: string; recover: string } | undefined {
  const { design } = deps;
  if (!design) return undefined;
  for (const repo of repos.filter((path) => path.startsWith(PROJECTS) && !design.exempt.includes(path))) {
    const own = `${repo}/${DESIGN}`;
    const file = deps.places.text(own);
    // A link to a file elsewhere brings the approval of another design, not one of this project.
    const elsewhere = "text" in file && file.path !== own;
    if ("text" in file && !elsewhere && design.approved(file.text)) continue;
    const why = !("text" in file) ? `${repo} has no ${DESIGN} that can be read` : elsewhere ? `${own} is no file of its own, it leads to ${file.path}` : `${own} is not approved`;
    return { reason: `${why}; ${id} was not opened.`, recover: `The architecture is step 1 of a project: example-architect writes it from .agents/architecture/ARCHITECTURE-TEMPLATE.md, outside a task, and the user approves it with "approve architecture". Then open ${id} again.` };
  }
  return undefined;
}
