/*
 * ---metadata---
 * type: app-source
 * @description: The handoff note as a file: its name from project and item, its text, and what its front matter says. A file is a note only with `type: handoff`, a project and the name that belongs to them.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-08): moved from logic.ts
 */

export interface Handoff {
  project: string;
  /** The work item, when the project has several tracks; each has a note of its own. */
  item?: string;
  /** The revision this note was written after; needed to replace a note of another session. */
  revision?: number;
  session: string;
  model?: string;
  persona?: string;
  /** The task the user gave, in their words. */
  task: string;
  done: string[];
  remaining: string[];
  /** The first concrete step for the next session. */
  next: string;
  /** Plan files and other documents the work follows, workspace-relative or absolute. */
  links?: string[];
  /** Where and how to run or check the work: paths, commands, ports. */
  run?: string;
  /** Decisions, warnings, and traps the next session must know. */
  notes?: string;
}

/** A linked file as seen from the handoff folder. */
export type LinkInfo = { href: string; exists: boolean };

export function slug(value: string, what = "project"): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!cleaned) {
    throw new Error(what === "project" ? "A project name is required." : `The ${what} ${JSON.stringify(value)} makes no file name. It needs a letter a to z or a digit, such as REL-08.`);
  }
  return cleaned;
}

/** `<project>` or `<project>--<item>`; a slug never has two dashes, so no project and item share a name with another pair. */
export const nameOf = (project: string, item?: string): string => (item?.trim() ? `${slug(project)}--${slug(item, "item")}` : slug(project));

/** Capitals, spaces and dashes make no other project; every other sign does (`C` and `C++`). */
export const same = (a: string, b: string): boolean => {
  const loose = (value: string) => value.toLowerCase().trim().replace(/[\s-]+/g, "-");
  return loose(a) === loose(b);
};
export const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();
export const titleOf = (project: string, item?: string): string => [project, item].map((part) => oneLine(part ?? "")).filter(Boolean).join(" / ");

/** What a note says of itself. */
export interface Head {
  project: string;
  /** Blank for the note without one. */
  item: string;
  session: string;
  persona: string;
  updated: string;
  status: string;
  progress: string;
  /** Counted over all notes of the project; 0 = a note from before revisions. */
  revision: number;
}

/** The front matter of a handoff note; undefined for any other text. The same words in the body are text. */
export function headOf(text: string): Head | undefined {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const field = (key: string): string => head.match(new RegExp(`^${key}:[ \\t]*(.+)$`, "m"))?.[1]?.trim() ?? "";
  if (field("type") !== "handoff" || !/[a-z0-9]/.test(field("project").toLowerCase())) return undefined;
  const [project, item, session, persona, updated, status, progress, revision] = ["project", "item", "session", "persona", "updated", "status", "progress", "revision"].map(field);
  return { project, item, session, persona, updated, status, progress, revision: /^\d{1,9}$/.test(revision) ? Number(revision) : 0 };
}

function list(items: string[], mark: string): string {
  return items.length ? items.map((item) => `- [${mark}] ${item.trim()}`).join("\n") : "- none";
}

export function handoffText(note: Handoff, links: Array<LinkInfo & { link: string }>, updated: string, revision = 1): string {
  const total = note.done.length + note.remaining.length;
  const status = note.remaining.length ? "open" : "done";
  const item = note.item?.trim() ? oneLine(note.item) : undefined;
  const title = [oneLine(note.project), item].filter(Boolean).join(" / ");
  const sections = [
    `---\ntype: handoff\ndescription: Current handoff for ${title}.\nproject: ${oneLine(note.project)}\n${item ? `item: ${item}\n` : ""}revision: ${revision}\nsession: ${oneLine(note.session)}\nmodel: ${oneLine(note.model ?? "unknown")}\npersona: ${oneLine(note.persona ?? "none")}\nupdated: ${updated}\nstatus: ${status}\nprogress: ${note.done.length}/${total}\n---`,
    `# Handoff: ${title}`,
    `## Task\n\n${note.task.trim()}`,
    `## Progress\n\n${note.done.length} of ${total} done, ${note.remaining.length} remaining.`,
    `## Done\n\n${list(note.done, "x")}`,
    `## Remaining\n\n${list(note.remaining, " ")}`,
    `## Next step\n\n${note.next.trim()}`
  ];
  if (links.length) {
    sections.push(`## Linked files\n\n${links.map((l) => `- [${l.link}](${l.href})${l.exists ? "" : " (missing)"}`).join("\n")}`);
  }
  if (note.run?.trim()) {
    sections.push(`## Run and check\n\n${note.run.trim()}`);
  }
  if (note.notes?.trim()) {
    sections.push(`## Notes and warnings\n\n${note.notes.trim()}`);
  }
  return `${sections.join("\n\n")}\n`;
}
