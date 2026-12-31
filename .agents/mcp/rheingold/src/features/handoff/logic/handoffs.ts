/*
 * ---metadata---
 * type: app-source
 * @description: Handoff use cases: render the handoff note of a project or of one work item, write it (replacing only the revision the caller knows), read it, list open handoffs newest first. Pure over the HandoffStore port and Clock; same text and file names as the old handoff.ts.
 * @layer: business
 * @depends: kernel/ports.ts, features/handoff/logic/note.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: noteBy (REL-07a)
 */
import type { Clock } from "../../../kernel/index.ts";
import { handoffText, headOf, nameOf, oneLine, same, slug, titleOf, type Handoff, type Head, type LinkInfo } from "./note.ts";

export interface OpenHandoff {
  project: string;
  item?: string;
  progress: string;
  updated: string;
  file: string;
}

/** Storage of `.agents/handoff/<name>.md`; `file` values are workspace-relative. */
export interface HandoffStore {
  link(link: string): LinkInfo;
  file(name: string): string;
  /** Read, change and replace in one step; `change` throws to leave all as it is. */
  update(name: string, change: (now: string | undefined) => string): void;
  /** Undefined only when there is none; throws when it cannot be read. */
  load(name: string): { file: string; text: string } | undefined;
  /** Every file of the folder; `text` is undefined for one that cannot be read. */
  all(): Array<{ name: string; file: string; text: string | undefined }>;
}

interface Found {
  /** Notes under their own name. */
  notes: Array<{ file: string; text: string; head: Head }>;
  /** Files with the content of a note under another name, such as the conflict copies of iCloud. */
  copies: Array<{ file: string; head: Head }>;
  unreadable: Array<{ name: string; file: string }>;
}

function find(store: HandoffStore): Found {
  const found: Found = { notes: [], copies: [], unreadable: [] };
  for (const { name, file, text } of store.all()) {
    const head = text === undefined ? undefined : headOf(text);
    if (text === undefined) found.unreadable.push({ name, file });
    else if (head && named(head) === name.toLowerCase()) found.notes.push({ file, text, head });
    else if (head) found.copies.push({ file, head });
  }
  return found;
}

/** The name a note belongs under; undefined when its item makes none. */
function named({ project, item }: Head): string | undefined {
  try {
    return nameOf(project, item);
  } catch {
    return undefined;
  }
}

const isFor = (head: Head, project: string, item?: string): boolean => same(head.project, project) && same(head.item, item ?? "");
const list = (files: Array<{ file: string }>): string => files.map(({ file }) => file).join(", ");
/** The files of a project by their name alone. */
const ofProject = (project: string) => ({ name }: { name: string }): boolean => name === slug(project) || name.startsWith(`${slug(project)}--`);

/** Why `file` is not the note of this project and item, with the way on. */
function stranger(file: string, head: Head | undefined): string {
  return head
    ? `${file} belongs to ${titleOf(head.project, head.item)}, whose name makes the same file name. Use that name if it is the same work, else another project or item name.`
    : `${file} is no handoff note. Tell the user, who can move it away; or use another project or item name.`;
}

/** Why this note may not take the place of `now`; undefined when it may. */
function conflict(now: string, file: string, note: Handoff, missing: string[]): string | undefined {
  const head = headOf(now);
  if (!head || !isFor(head, note.project, note.item)) return stranger(file, head);
  const { revision, session, persona, updated } = head;
  if (note.revision === undefined ? session !== oneLine(note.session) : note.revision !== revision) {
    const by = [persona, updated].filter(Boolean).join(", ");
    return `${file} is at revision ${revision}${by ? ` (${by})` : ""}, ${note.revision === undefined ? "written by another session" : `not ${note.revision}`}. Read it with handoff_read, keep what still holds and repeat with revision ${revision}; for another track of the project name its item.`;
  }
  return missing.length ? `These links do not exist: ${missing.join(", ")}. Correct them or leave them out, then repeat.` : undefined;
}

/** A named revision says that a note was read; without a note here it was another one. */
function nothingThere(store: HandoffStore, file: string, note: Handoff): string | undefined {
  if (!note.revision) return undefined;
  const others = find(store).notes.filter(({ head }) => same(head.project, note.project)).map(({ head }) => head.item || "(no item)");
  return `There is no ${file}, so revision ${note.revision} is that of another note. ${others.length ? `${oneLine(note.project)} has notes for: ${others.join(", ")}. Repeat with the item you read; ` : ""}for a new note leave revision out.`;
}

/** One count for all notes of a project, so the revision of one never fits another (review 2 F9). */
const nextRevision = (store: HandoffStore, project: string, own = 0): number =>
  Math.max(own, ...find(store).notes.filter(({ head }) => same(head.project, project)).map(({ head }) => head.revision)) + 1;

/** Writes the note of the project or of its item. Another session's note, a stale revision, a file of something else or a missing link leaves what is there. Returns the file and links that do not exist. */
export function writeHandoff(store: HandoffStore, clock: Clock, note: Handoff): { file: string; missingLinks: string[] } {
  const name = nameOf(note.project, note.item);
  const links = (note.links ?? []).map((link) => ({ link, ...store.link(link) }));
  const missingLinks = links.filter((l) => !l.exists).map((l) => l.link);
  const file = store.file(name);
  store.update(name, (now) => {
    const problem = now === undefined ? nothingThere(store, file, note) : conflict(now, file, note, missingLinks);
    if (problem) throw new Error(`Nothing was written. ${problem}`);
    return handoffText(note, links, clock.now().toISOString(), nextRevision(store, note.project, now === undefined ? 0 : headOf(now)?.revision));
  });
  return { file, missingLinks };
}

/** The file of the note of this project and item, when this session wrote it. */
export function noteBy(store: HandoffStore, project: string, item: string, session: string): string | undefined {
  return find(store).notes.find(({ head }) => isFor(head, project, item) && head.session === oneLine(session))?.file;
}

export interface ReadHandoff {
  file: string;
  text: string;
  /** What a write of another session has to name; 0 = a note from before revisions. */
  revision?: number;
  /** The notes to choose from, when the project has several. */
  items?: Array<{ item: string; status: string; progress: string; revision: number; file: string }>;
  /** Files beside the notes that need a look: copies and unreadable ones. */
  warning?: string;
}

/** The note of the item (blank = the one without an item); without `item` the only note of the project, or the list when there are several or one cannot be read. */
export function readHandoff(store: HandoffStore, project: string, item?: string): ReadHandoff {
  const all = find(store);
  const notes = all.notes.filter(({ head }) => same(head.project, project) && (item === undefined || same(head.item, item)));
  const copies = all.copies.filter(({ head }) => same(head.project, project));
  const unreadable = all.unreadable.filter(item === undefined ? ofProject(project) : ({ name }) => name === nameOf(project, item));
  const warnings = [
    copies.length ? `Not used, a copy of a note under another name: ${list(copies)}. Compare it with the note and tell the user.` : "",
    unreadable.length ? `Cannot be read: ${list(unreadable)}. Tell the user; do not write that note anew.` : ""
  ].filter(Boolean).join(" ");
  const warning = warnings ? { warning: warnings } : {};
  if (notes.length === 1 && !unreadable.length) return { file: notes[0].file, text: notes[0].text, revision: notes[0].head.revision, ...warning };
  if (notes.length) {
    const items = notes.map(({ file, head: { item, status, progress, revision } }) => ({ item, status, progress, revision, file }));
    return { file: "", text: `${project} has several handoff notes. Call handoff_read again with the item you continue; a blank item is the note without one.`, items, ...warning };
  }
  const there = unreadable.length ? undefined : store.load(nameOf(project, item));
  return { file: "", text: `No handoff note for ${titleOf(project, item)}.${there ? ` ${stranger(there.file, headOf(there.text))}` : ""}`, ...warning };
}

/** Notes that still have remaining work, newest first; one that cannot be read is named too, with what its file name says. */
export function listOpenHandoffs(store: HandoffStore): OpenHandoff[] {
  const { notes, unreadable } = find(store);
  return [
    ...notes
      .filter(({ head }) => head.status === "open")
      .map(({ file, head: { project, item, progress, updated } }) => ({ project, ...(item ? { item } : {}), progress, updated, file }))
      .sort((left, right) => right.updated.localeCompare(left.updated)),
    ...unreadable.map(({ name, file }) => {
      const [project, item] = name.split("--");
      return { project, ...(item ? { item } : {}), progress: "cannot be read", updated: "", file };
    })
  ];
}
