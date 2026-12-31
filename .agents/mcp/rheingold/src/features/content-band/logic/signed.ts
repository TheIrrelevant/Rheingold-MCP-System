/*
 * ---metadata---
 * type: app-source
 * @description: What the signatures of a post say: whether new ones close a change, which bad dates wait for a correction (REL-11c), and about a stage move the last verdict of a notes section, who signed last, and whether an approval is new in the write that makes the move (REL-11a). Pure.
 * @layer: business
 * @depends: features/content-band/logic/dates.ts, features/content-band/logic/parse.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: a corrected signature stays out for good (REL-11c review 1)
 */
import { dateRefusal, instant, isBad } from "./dates.ts";
import { type Post, sectionRole, type Signature, signatures } from "./parse.ts";

export function approvedBy(post: Post, section: string): boolean {
  const last = signatures(post.sections.get(section) ?? "").at(-1);
  return last?.verdict?.toLowerCase() === "approved";
}

const REQUIRED = ["persona", "role", "model", "stage", "date"] as const;

/** How a correction names the date of a signature. */
const named = (sig: Signature): string => sig.date || "missing";
/** The signatures of a section without those a later one corrects: these stay out for good, also when a date that lay ahead has come. */
const standing = (sigs: Signature[]): Signature[] => sigs.filter((sig, i) => !sigs.slice(i + 1).some((later) => later.corrects === named(sig)));
/** The bad dates in a section that still wait for a correction. */
const badDates = (sigs: Signature[], now: number | undefined): string[] => standing(sigs).filter((sig) => isBad(sig.date, now)).map(named);

/** Why the signatures of a changed section do not close the change; undefined when they do: the old ones stand untouched, the new ones are complete, dated and by the writer. */
export function signatureRefusal(before: string, after: string, writer: string, now: number | undefined): string | undefined {
  const [old, all] = [signatures(before), signatures(after)];
  if (old.some((sig, i) => all[i]?.raw !== sig.raw)) return "earlier signature blocks are append-only";
  const fresh = all.slice(old.length);
  const foreign = fresh.find((sig) => sig.persona !== writer);
  if (foreign) return `signature says ${foreign.persona ?? "nobody"}, but the writer is ${writer}; sign only your own work`;
  if (!fresh.length) return "close the change with a new ```signature block (persona, role, model, stage, date)";
  const missing = REQUIRED.filter((key) => fresh.some((sig) => !sig[key]));
  if (missing.length) return `signature lacks ${missing.join(", ")}`;
  for (const sig of fresh) {
    const date = dateRefusal(sig.date ?? "", now);
    if (date) return date;
    if (sig.corrects !== undefined && !badDates(old, now).includes(sig.corrects)) return `"corrects: ${sig.corrects}" names no bad date of an earlier signature in this section`;
  }
  return undefined;
}

/** Why the dates of a post stop its stage move: a new signature with a bad one, or an old bad one nobody has corrected, as the order of the signatures is not known until then. */
export function dateStop(before: Post, after: Post, now: number | undefined): string | undefined {
  for (const [name, text] of after.sections) {
    const [old, all] = [signatures(before.sections.get(name) ?? ""), signatures(text)];
    const wrong = all.slice(old.length).map((sig) => sig.date && dateRefusal(sig.date, now)).find(Boolean);
    if (wrong) return `${name}: ${wrong}`;
    const date = badDates(all, now).find((one) => badDates(old, now).includes(one));
    if (date) return `${name} has a signature with the date "${date}", which cannot be read as a time in Berlin or lies ahead. Before any stage move the owner of that section (${sectionRole(name)}) adds a new signature there with the line "corrects: ${date}"; the old one stays as it is`;
  }
  return undefined;
}

/** The mover signed the post at least as late as anyone else: same edit, or a note signed just before the move. A corrected signature does not count. */
export function signedMove(post: Post, writer: string): boolean {
  const all = [...post.sections.values()].flatMap((text) => standing(signatures(text)));
  const latest = (mine: boolean) => Math.max(...all.filter((sig) => (sig.persona === writer) === mine).map((sig) => instant(sig.date) ?? 0));
  return all.some((sig) => sig.persona === writer) && latest(true) >= latest(false);
}

/** The two moves an approval opens, and the notes it stands in. */
const APPROVES: Record<string, string> = { "brand-review > lizzy-gate": "Notes / Brand Manager", "lizzy-gate > master": "Notes / Lizzy" };

/** An approval opens its move only from the same write: dates cannot tell whether an earlier one is about the text as it is now. */
export function oldApproval(before: Post, after: Post): boolean {
  const notes = APPROVES[`${before.stage} > ${after.stage}`];
  const count = (post: Post) => signatures(post.sections.get(notes) ?? "").length;
  return notes !== undefined && count(after) <= count(before);
}
