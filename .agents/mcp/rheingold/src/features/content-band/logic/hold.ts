/*
 * ---metadata---
 * type: app-source
 * @description: The hold on a post that is taken back from the queue while Buffer still has its old text (audit A2, REL-11b): the lead signs `hold: buffer <id>` in the write that takes it back, and it goes into the queue again only in a write in which the Social Media Manager signs `released: buffer <id>`. Both lines stand inside signature blocks, which nobody can change later. The hook only reads them; it never touches Buffer. Pure.
 * @layer: business
 * @depends: features/content-band/logic/parse.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: a held post cannot vanish, one id per signature, the full wording of the id first (REL-11b review 1)
 */
import { type Post, type Signature, signatures, STAGES } from "./parse.ts";

/** The two lines, and the notes whose signatures may carry them. */
const NOTES = { hold: "Notes / Lizzy", released: "Notes / Social Media Manager" } as const;
type Line = keyof typeof NOTES;
const LINES = Object.keys(NOTES) as Line[];

/** How the Social Media Manager notes the queued post: "Buffer post id <id>"; the shorter forms of older notes count only where that one is missing. Channel, organisation and asset ids are worded otherwise. */
const NOTED = [/\bbuffer post id:?\s*([0-9a-f]{24})\b/gi, /\b(?:post|buffer) id:?\s*([0-9a-f]{24})\b/gi];

const signed = (post: Post | undefined, line: Line, here: boolean): Signature[] =>
  [...(post?.sections ?? [])].filter(([name]) => (name === NOTES[line]) === here).flatMap(([, text]) => signatures(text)).filter((sig) => sig[line] !== undefined);
/** The Buffer ids a line names in its notes, oldest first; another form than one `buffer <id>` stays as it is and fits nothing. */
const ids = (post: Post | undefined, line: Line): string[] =>
  signed(post, line, true).map((sig) => (/^buffer ([0-9a-f]{24})$/i.exec(sig[line] ?? "")?.[1] ?? `"${sig[line]}"`).toLowerCase());

/** Why a write may not leave the hold lines of a post like this; undefined when it may. */
export function holdRefusal(before: Post | undefined, after: Post | undefined, lead: string): string | undefined {
  const open = ids(before, "hold").length > ids(before, "released").length ? ids(before, "hold").at(-1) : undefined;
  if (!after) return open && `on hold, Buffer had the old text as ${open}; the post may not vanish or lose its heading, or the hold is gone too. A post that is dropped stays in the file`;
  const at = (post: Post | undefined) => STAGES.indexOf(post?.stage as never);
  const move = `${before?.stage} -> ${after.stage}`;
  const back = before?.stage === "queued" && at(after) < at(before);
  const noted = NOTED.map((form) => [...(before?.sections.get(NOTES.released) ?? "").matchAll(form)].at(-1)?.[1].toLowerCase()).find(Boolean);
  if (back && !noted) return `${move}: Buffer may still have this text, but ${NOTES.released} names no Buffer post id; the Social Media Manager notes it first ("Buffer post id <id>")`;
  const due: Record<Line, string | undefined> = { hold: back ? noted : undefined, released: move === "approved -> queued" ? open : undefined };
  for (const line of LINES) {
    if (signed(after, line, false).length > signed(before, line, false).length) return `"${line}: buffer <id>" stands only in a signature of ${NOTES[line]}`;
    const fresh = ids(after, line).slice(ids(before, line).length);
    if (fresh.join() === (due[line] ?? "")) continue;
    if (!due[line]) return line === "hold" ? `a hold is signed only in the write that takes a queued post back` : `a release is signed only in the write that moves a held post approved -> queued`;
    const wanted = `one new signature in ${NOTES[line]} with the line "${line}: buffer ${due[line]}"`;
    return line === "hold"
      ? `${move} needs ${wanted}, in the same edit. Buffer still has the old text and publishes it at its time: ${lead} tells the user at once, only the Social Media Manager changes Buffer, on the user's go`
      : `on hold, Buffer had the old text as ${due[line]}. ${move} needs ${wanted}, in the same edit, after that entry was replaced or deleted in Buffer on the user's go and checked`;
  }
  return undefined;
}
