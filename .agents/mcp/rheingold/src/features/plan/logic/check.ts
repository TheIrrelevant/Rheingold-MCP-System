/*
 * ---metadata---
 * type: app-source
 * @description: The check of masterplan.md before anything is written from it: one schedule section with a heading after it, view markers in whole pairs with nothing of the user's between them, comments that end, and every row readable. The parser stays lenient; this says what it would miss. Pure.
 * @layer: business
 * @depends: features/plan/logic/recurring.ts, features/plan/logic/view.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: generated rows in their exact form, never judged by their task text (REL-09 review 2)
 */
import { readRow, SCHEDULE, sectionStart } from "./recurring.ts";
import { marker, VIEW_BLOCKS } from "./view.ts";

export interface PlanProblem {
  /** Line in masterplan.md, from 1; 0 when the plan as a whole is meant. */
  line: number;
  row: string;
  reason: string;
  /** "row": a list row the parser itself reports as invalid; "plan": something it would pass over in silence. */
  kind: "row" | "plan";
}

const BULLET = /^\s*[-*]\s/;
/** A tag at the start of a line, whatever stands in the place of the dash. Links are none. */
const TAGGED = /^[^\p{L}\p{N}|[]*(?:\d+[.)]\s*)?(?:\[[ xX]\]\s*)?\[\s*(?:daily|weekly|monthly|date)\s*(?:[:;]|\](?!\())/iu;
/** Any bracket at the start of a line that is no link and no link definition: a tag, perhaps a misspelt one. */
const BRACKET = /^[^\p{L}\p{N}|[]*(?:\d+[.)]\s*)?\[[^\]]*(?:\](?![(:])|$)/u;
/** A tag anywhere in a line. */
const TAG = /\[\s*(?:daily|weekly|monthly|date)\s*(?:[:;]|\](?!\())/i;
/** Two rows in one line: a dash and a tag in the text of a task. */
const JOINED = /\].*[-*]\s+(?:\[[ xX]\]\s*)?\[\s*(?:daily|weekly|monthly|date)\s*(?:[:;]|\](?!\())/i;
/** The list and table rows view.ts writes; they carry task texts, which may look like anything. */
const GENERATED = /^(?:- \*\*(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d\.\d\d\*\*(?: \(today\))?$|  - (?:🔴|🟢|🔵|🟣|⚪) |- nothing scheduled$|\|)/u;
const SECTION = new RegExp(`^##\\s+(?:[^\\w\\s]+\\s+)?${SCHEDULE}\\s*$`, "iu");

/** The line without its comments, and whether a comment is still open after it. */
function outsideComments(line: string, open: boolean): { text: string; open: boolean; reopened: boolean } {
  let text = "";
  let rest = line;
  let inside = open;
  let reopened = false;
  while (rest) {
    const at = rest.indexOf(inside ? "-->" : "<!--");
    const part = at < 0 ? rest : rest.slice(0, at);
    if (!inside) text += part;
    else if (part.includes("<!--")) reopened = true;
    if (at < 0) break;
    rest = rest.slice(at + (inside ? 3 : 4));
    inside = !inside;
  }
  return { text, open: inside, reopened };
}

/** Follows the view markers of the section; `open` is the block the current line stands in. */
function markerCheck(add: (line: number, row: string, reason: string) => void) {
  const seen = new Set<string>();
  let open: { block: string; line: number; row: string } | undefined;
  return {
    inView: () => open !== undefined,
    read(line: number, row: string, inSection: boolean): boolean {
      const found = /<!--\s*calendar-view:([\w-]+):(start|end)\s*-->/.exec(row);
      if (!found) return false;
      const [, block, edge] = found;
      if (!inSection) add(line, row, "a view marker outside the schedule section");
      else if (!VIEW_BLOCKS.some((name) => name === block)) add(line, row, `an unknown view "${block}"`);
      else if (row.trim() !== marker(block, edge as "start" | "end")) add(line, row, `the marker must stand alone, as ${marker(block, edge as "start" | "end")}`);
      if (!inSection) return true;
      if (seen.has(`${block}:${edge}`)) add(line, row, "this marker stands twice");
      seen.add(`${block}:${edge}`);
      if (edge === "start") {
        if (open) add(line, row, `the view "${open.block}" from line ${open.line} has not ended here`);
        open = { block, line, row };
      } else {
        if (open?.block !== block) add(line, row, `the end of the view "${block}" without its start`);
        open = undefined;
      }
      return true;
    },
    end() {
      if (open) add(open.line, open.row, `the view "${open.block}" has no end marker; the rows after it are not read`);
    }
  };
}

/** Everything that makes the schedule of the plan unsafe to write from; empty when it is sound. */
export function checkSchedule(text: string): PlanProblem[] {
  const lines = text.split("\n");
  const problems: PlanProblem[] = [];
  const add = (line: number, row: string, reason: string, kind: PlanProblem["kind"] = "plan") => void problems.push({ line, row: row.trim(), reason, kind });
  const start = sectionStart(lines, SCHEDULE);
  if (start < 0) add(0, "", "there is no schedule section (## Daily Jobs)");
  const next = start < 0 ? -1 : lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  if (start >= 0 && next < 0) add(start + 1, lines[start], "no ## heading follows the schedule section; the file may be cut off");
  const end = next < 0 ? lines.length : next;
  const views = markerCheck(add);
  let comment = 0;
  lines.forEach((row, index) => {
    const line = index + 1;
    const inSection = start >= 0 && index > start && index < end;
    if (index === end && next >= 0) {
      if (comment) add(comment, lines[comment - 1], "this comment does not end in its section");
      views.end();
    }
    // A task text cut short in a view may have lost the end of its comment.
    const seen = views.inView() && GENERATED.test(row) ? { text: "", open: comment > 0, reopened: false } : outsideComments(row, comment > 0);
    if (seen.reopened && index < end) add(comment || line, lines[(comment || line) - 1], `this comment has not ended when line ${line} opens another one`);
    const hidden = comment > 0;
    comment = seen.open ? (seen.reopened || !hidden ? line : comment) : 0;
    if (index === start && hidden) add(line, row, "the first schedule heading stands inside a comment");
    if (index !== start && SECTION.test(seen.text)) add(line, row, "a second schedule section; only the first is read");
    if (views.read(line, row, inSection)) return;
    if (!inSection) {
      if (TAGGED.test(seen.text)) add(line, row, "a row with a tag outside the schedule section is not read");
    } else if (views.inView()) {
      if (!GENERATED.test(row) && (/^\s*(?:[-*+]|\d+[.)])\s/.test(row) || BRACKET.test(row) || TAG.test(row) || /^#{1,6}\s/.test(row))) add(line, row, "this stands inside a generated view; the next refresh would delete it");
    } else if (BULLET.test(row) && !BULLET.test(seen.text)) {
      if (TAGGED.test(row)) add(line, row, "a row inside a comment is still read; delete it or take the comment away");
    } else if (BULLET.test(row)) {
      if (!readRow(row)) add(line, row, "the tag of this row cannot be read: its form, a day or time that does not exist, or a window that never holds it", "row");
      else if (JOINED.test(seen.text)) add(line, row, "two rows in one line; only the first is read");
    } else if (BRACKET.test(seen.text) || TAG.test(seen.text)) add(line, row, "a row needs a dash and a space before its tag");
  });
  if (comment) add(comment, lines[comment - 1], "this comment does not end");
  if (next < 0) views.end();
  return problems.sort((a, b) => a.line - b.line);
}

/** One line for a person: where, what, and the row. */
export const tellProblem = ({ line, row, reason }: PlanProblem): string => `${line ? `line ${line}: ` : ""}${reason}${row ? `: ${row}` : ""}`;
