/*
 * ---metadata---
 * type: app-source
 * @description: The text of a post that approvals are about (audit A2, REL-11a): every section but the notes and the schedule, and the embedded assets, without signature blocks. From lizzy-gate on it is closed: a change needs the post sent back first, so what was approved is always what stands there. Pure.
 * @layer: business
 * @depends: kernel/types.ts, features/content-band/logic/parse.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: a correction of a date is no text (REL-11c)
 */
import { type Post, sectionRole, STAGES } from "./parse.ts";

/** With a space at its end, as no section name has one. */
const EMBEDDED = "embedded assets ";
/** A signature block with nothing but its fields; any other line in one is text. */
const SIGNED = /```signature\n(?:[ \t]*(?:(?:persona|role|model|stage|verdict|date|corrects):[^\n]*)?\n)*```/g;

/** Name -> text of what is approved. A signature alone, or a blank line, is no change of it. */
function parts(post: Post): Map<string, string> {
  const plain = (text: string) => text.replace(SIGNED, "").replace(/\s+$/gm, "").trim();
  const sections = [...post.sections].filter(([name]) => !/^notes\b/i.test(name) && sectionRole(name) !== "social media manager");
  return new Map([[EMBEDDED, plain(post.lead)], ...sections.map(([name, text]) => [name, plain(text)] as const)]);
}

/** The approved text as one string, to compare it with what stands there later. */
export const approvedText = (post: Post): string => JSON.stringify([...parts(post)].filter(([, text]) => text).sort(([a], [b]) => (a < b ? -1 : 1)));

const at = (stage: string | undefined): number => STAGES.indexOf(stage as never);
const GATE = at("lizzy-gate");

/** Why a write may not do this to a post whose text is closed before or after it; undefined when it may. After publication the assets are free: they move to the archive, so the way back leads through the review. */
export function closedChange(before: Post, after: Post | undefined): string | undefined {
  if (at(before.stage) < GATE && at(after?.stage) < GATE) return undefined;
  if (!after) return "it may not vanish or lose its heading";
  if (before.stage === "published" && after.stage !== "published" && at(after.stage) >= GATE) return `it was published, so it may not go back to ${after.stage}`;
  const [old, now] = [parts(before), parts(after)];
  const free = (name: string) => before.stage === "published" && after.stage === "published" && (name === EMBEDDED || sectionRole(name) === "assets");
  const changed = [...new Set([...old.keys(), ...now.keys()])].filter((name) => !free(name) && (old.get(name) ?? "") !== (now.get(name) ?? ""));
  return changed.length ? `${changed.join(", ").trim()} may not change` : undefined;
}
