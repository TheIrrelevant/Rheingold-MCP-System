/*
 * ---metadata---
 * type: app-source
 * @description: Content band rules for one write to a monthly content file: section owners, append-only signatures signed by the writer, stage moves by their role with the needed approvals and a signed move, head, header and asset ownership. Pure; the band roles come in from Config.band.
 * @layer: business
 * @depends: kernel/types.ts, features/content-band/logic/parse.ts, features/content-band/logic/approval.ts, logic/hold.ts, logic/signed.ts, logic/text.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: dates of signatures, their check moved to signed.ts (REL-11c)
 */
import { ALLOW, type Verdict } from "../../../kernel/index.ts";
import { normalizePostId } from "./approval.ts";
import { holdRefusal } from "./hold.ts";
import { type ContentDoc, parseContent, type Post, sectionRole, STAGES } from "./parse.ts";
import { approvedBy, dateStop, oldApproval, signatureRefusal, signedMove } from "./signed.ts";
import { closedChange } from "./text.ts";

/** Forward stage moves and the role that may make them. The lead may also send any post back to an earlier stage. */
const MOVES: Array<[string, string, string]> = [
  ["copy", "assets", "lizzy"],
  ["assets", "assembled", "lizzy"],
  ["assembled", "scheduled", "social media manager"],
  ["scheduled", "brand-review", "lizzy"],
  ["brand-review", "lizzy-gate", "brand manager"],
  ["brand-review", "copy", "brand manager"],
  ["brand-review", "assets", "brand manager"],
  ["lizzy-gate", "master", "lizzy"],
  ["master", "approved", "lizzy"],
  ["approved", "queued", "social media manager"],
  ["queued", "published", "social media manager"]
];

function deny(what: string): Verdict {
  return { allow: false, reason: `Content band: ${what}. Rules: MEMORY.md, Content band.` };
}

/** Same text up to blank lines and spaces at its edges: a boundary newline is not an edit of the neighbour. */
function same(a: string | undefined, b: string | undefined): boolean {
  return a === undefined || b === undefined ? a === b : a.trim() === b.trim();
}

/** Band roles (Config.band) -> persona ids; an unknown role falls back to lizzy. */
export type BandRoles = Record<string, string[]>;

const members = (roles: BandRoles, role: string): string[] => roles[role] ?? roles.lizzy ?? [];

function plays(roles: BandRoles, writer: string | undefined, role: string): boolean {
  return writer !== undefined && members(roles, role).includes(writer);
}

/** A changed section: owner writes it, old signatures stay untouched, a new complete signature by the writer closes it. */
function checkSection(roles: BandRoles, postId: string, name: string, before: string | undefined, after: string | undefined, writer: string, now: number | undefined): Verdict {
  const role = sectionRole(name);
  const where = `Post ${postId} / ${name}`;
  if (!plays(roles, writer, role)) {
    return deny(`${writer} may not write ${where} (owner: ${role}, ${members(roles, role).join(" or ")})`);
  }
  if (after === undefined) {
    return deny(`${where} may not be removed; sections and their signatures are the post's history`);
  }
  const refusal = signatureRefusal(before ?? "", after, writer, now);
  return refusal ? deny(`${where}: ${refusal}`) : ALLOW;
}

/** The user's approval of posts in the current turn (normalized ids, see approval.ts) and the name deny texts use. */
export interface UserApproval {
  posts: readonly string[];
  userName: string;
  /** Is this the text the user approved, in this file? Without it the number alone counts (tests). */
  isText?(post: Post): boolean;
}

const NO_APPROVAL: UserApproval = { posts: [], userName: "the user" };

function checkStage(roles: BandRoles, lead: string, post: Post, before: Post, writer: string, approval: UserApproval, now: number | undefined): Verdict {
  const [from, to] = [before.stage, post.stage];
  if (from === to) {
    return ALLOW;
  }
  if (!to || !(STAGES as readonly string[]).includes(to)) {
    return deny(`Post ${post.id}: unknown stage "${to ?? ""}" (${STAGES.join(" > ")})`);
  }
  const back = from !== undefined && STAGES.indexOf(to as never) < STAGES.indexOf(from as never);
  const move = MOVES.find(([a, b]) => a === from && b === to);
  if (!(back && plays(roles, writer, "lizzy")) && !(move && plays(roles, writer, move[2]))) {
    return deny(`Post ${post.id}: ${writer} may not move ${from ?? "new"} -> ${to}`);
  }
  const bad = dateStop(before, post, now);
  if (bad) {
    return deny(`Post ${post.id}: ${bad}`);
  }
  if (to === "lizzy-gate" && !approvedBy(post, "Notes / Brand Manager")) {
    return deny(`Post ${post.id}: lizzy-gate needs a Brand Manager signature with verdict: approved`);
  }
  if (to === "master" && !approvedBy(post, "Notes / Lizzy")) {
    return deny(`Post ${post.id}: master needs a ${lead} signature with verdict: approved`);
  }
  if (to === "approved" && from === "master" && !approval.posts.includes(normalizePostId(post.id))) {
    return deny(`Post ${post.id}: master -> approved needs ${approval.userName}'s own approval in this turn: ${approval.userName} writes "approve ${post.id}" in their message`);
  }
  if (to === "approved" && from === "master" && approval.isText?.(post) === false) {
    return deny(`Post ${post.id}: ${approval.userName}'s approval of this turn is not for this brand, month and text; ask for a new one`);
  }
  if (oldApproval(before, post)) {
    return deny(`Post ${post.id}: ${from} -> ${to} needs a new signature with verdict: approved in the same edit as the move, so that it is about the text as it stands now`);
  }
  const held = holdRefusal(before, post, lead);
  if (from !== undefined && (held || !signedMove(post, writer))) {
    return deny(`Post ${post.id}: ${held ?? `sign the move ${from} -> ${to}: add your signature in your notes section first (or in the same edit), at least as new as the post's latest signature`}`);
  }
  return ALLOW;
}

function checkPost(roles: BandRoles, lead: string, id: string, before: Post | undefined, after: Post | undefined, writer: string, approval: UserApproval, now: number | undefined): Verdict {
  const closed = before && closedChange(before, after);
  if (closed) {
    return deny(`Post ${id}: ${closed}; the text is closed from lizzy-gate on, because it was approved as it stands. ${lead} first sends the post back to brand-review or earlier, in a write of its own; after the change it is reviewed and approved again`);
  }
  const held = holdRefusal(before, after, lead);
  if (!after) {
    return held ? deny(`Post ${id}: ${held}`) : plays(roles, writer, "lizzy") ? ALLOW : deny(`only ${lead} may remove Post ${id}`);
  }
  if (!before) {
    if (!plays(roles, writer, "lizzy") && !plays(roles, writer, "copywriter")) {
      return deny(`only ${lead} or the copywriter may add Post ${id}`);
    }
    if (after.stage !== "copy") {
      return deny(`a new Post ${id} starts at stage: copy`);
    }
  } else {
    if (before.header !== after.header && !plays(roles, writer, "lizzy") && !plays(roles, writer, "social media manager")) {
      return deny(`only ${lead} or the Social Media Manager may change the header of Post ${id}`);
    }
    if (!same(before.lead, after.lead) &&!plays(roles, writer, "assets")) {
      return deny(`only ${lead} or the asset owners may change the embedded assets of Post ${id}`);
    }
    const stage = checkStage(roles, lead, after, before, writer, approval, now);
    if (!stage.allow) {
      return stage;
    }
  }
  const names = new Set([...(before?.sections.keys() ?? []), ...after.sections.keys()]);
  for (const name of names) {
    const old = before?.sections.get(name);
    const text = after.sections.get(name);
    if (!same(old, text)) {
      const verdict = checkSection(roles, id, name, old, text, writer, now);
      if (!verdict.allow) {
        return verdict;
      }
    }
  }
  return held ? deny(`Post ${id}: ${held}`) : ALLOW;
}

/** Band check for one write to a content file. `writer` is the persona id doing the write, if known. */
/** `lead` is the name texts use for the band lead (Config.personaNames of the lizzy role). */
/** `approval`: the posts the user approved in this turn; without it no post may move master -> approved. `time`: now, in ms; without it no date counts as lying ahead (tests). */
export function checkBand(roles: BandRoles, before: string, after: string, writer: string | undefined, lead: string, approval: UserApproval = NO_APPROVAL, time?: number): Verdict {
  if (!writer) {
    return deny("the writer's persona is unknown; spawn band workers with subagent_type set to the persona id");
  }
  const old: ContentDoc = parseContent(before);
  const now: ContentDoc = parseContent(after);
  if (!same(old.head, now.head) &&!plays(roles, writer, "lizzy")) {
    return deny(`only ${lead} may change the file head (front matter, title, intro)`);
  }
  if (now.twice.length) {
    return deny(`Post ${now.twice.join(", ")} stands more than once in the file; a post has one number and one heading`);
  }
  const ids = new Set([...old.posts.keys(), ...now.posts.keys()]);
  for (const id of ids) {
    const verdict = checkPost(roles, lead, id, old.posts.get(id), now.posts.get(id), writer, approval, time);
    if (!verdict.allow) {
      return verdict;
    }
  }
  return ALLOW;
}
