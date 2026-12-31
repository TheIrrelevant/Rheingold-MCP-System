/*
 * ---metadata---
 * type: app-source
 * @description: User approval of content-band posts (ADR 0014, from the public copy's band-approval): the user's own prompt "approve P03 P04" (also "approve post 3, 4") opens the master -> approved move for exactly those posts, that turn only; children never open it. With the content files at hand each post is bound to the one brand, month and text at master it means (REL-11a). Pure over SessionPort.
 * @layer: business
 * @depends: kernel/ports.ts, kernel/prompt-text.ts, features/content-band/logic/parse.ts, features/content-band/logic/text.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: an unreadable folder keeps a post closed (FSR-01)
 */
import { approvalTargets, userText, type ApprovedText, type SessionPort } from "../../../kernel/index.ts";
import { parseContent } from "./parse.ts";
import { approvedText } from "./text.ts";

/** Post ids without leading zeros, so "P03", "3" and "03" match. */
export const normalizePostId = (id: string): string => String(Number(id.replace(/\D/g, "")));

/** Post ids the prompt approves ("approve P03 P04", "approve post 3, 4"); a step id such as EDT-06 is no post. */
export function approvedIds(prompt: string): string[] {
  return [...new Set(approvalTargets(prompt).filter((id) => /^P?\d+$/.test(id)).map(normalizePostId))];
}

/** The monthly content files as they are now; `text` is undefined when a file cannot be read. `lost` marks a folder that cannot be read: the folder names known of it, below the agency folder. */
export type ContentFiles = () => Array<{ path: string; text: string | undefined; lost?: readonly string[] }>;

/** The folder names below the agency folder as a place: "LinkedIn/ExampleBrand 2026-12", or as far as they go. The third is the content folder. */
const nameOf = ([platform = "", brand, , ...rest]: readonly string[]): string => `${platform}${brand ? `/${brand}` : ""} ${/\d{4}-\d{2}/.exec(rest.join("/"))?.[0] ?? ""}`.trim();
const namesIn = (path: string): string[] => path.split(/[\\/]/).slice(-5);

/** Platform, brand and month a content file is for, as its path names them: "LinkedIn/ExampleBrand 2026-12". */
export const placeOf = (path: string): string => nameOf(namesIn(path));

const MONTH = /^\d{4}-\d{2}$/;
/** Platform, brand and month in words, each from its own folder: a date in the name of a brand is no month. An empty part is not known. */
const partsOf = ([platform = "", brand = "", , ...rest]: readonly string[]): string[][] => [...[platform, brand].map((name) => name.toLowerCase().split(" ").filter(Boolean)), /\d{4}-\d{2}/.exec(rest.join("/"))?.slice(0, 1) ?? []];

/** The words name another platform, brand or month than an unreadable folder is known to have; what is not known of it rules nothing out. */
function ruledOut(lost: readonly string[], words: readonly string[], all: ReadonlyArray<readonly string[]>): boolean {
  const [own, others] = [partsOf(lost), all.map(partsOf)];
  return words.some((word) => {
    const kinds = [0, 1, 2].filter((kind) => (kind === 2 && MONTH.test(word)) || others.some((parts) => parts[kind].includes(word)));
    return kinds.length > 0 && kinds.every((kind) => own[kind].length > 0 && !own[kind].includes(word));
  });
}

/** "approve LinkedIn P03", "approve Instagram 2026-12 P03": the names before the posts, and the prompt without them for the one reader of approvals. `anyMonth`: a month no file is known for counts as a name too. */
function named(prompt: string, places: readonly string[], anyMonth: boolean): { words: string[]; plain: string } {
  const text = userText(prompt);
  const names = [...new Set(places.flatMap((place) => place.toLowerCase().split(/[/ ]/)))].filter(Boolean).map((name) => name.replace(/[^a-z0-9-]/g, "\\$&"));
  if (anyMonth) names.push("\\d{4}-\\d{2}");
  const opening = names.length ? new RegExp(`^([^"'\`]*?\\bapprove)((?:\\s+(?:${names.join("|")}))+)(?=\\s)`, "i").exec(text) : null;
  if (!opening || (opening[1].match(/\bapprove\b/gi) ?? []).length > 1) return { words: [], plain: prompt };
  return { words: opening[2].trim().toLowerCase().split(/\s+/), plain: opening[1] + text.slice(opening[0].length) };
}

/** User prompt: open the approved move for the named posts in this turn, each bound to the one text at master it can mean; every other prompt closes it. */
export function onApprovalPrompt(session: SessionPort, userName: string, id: string, prompt: string, files?: ContentFiles, print: (text: string) => string = (text) => text): string | undefined {
  const state = session.read(id);
  // The files are read only for a message that can hold an approval.
  const all = files && !state.child && /\bapprove\b/i.test(prompt) ? files().map(({ path, text, lost }) => ({ place: lost ? nameOf(lost) : placeOf(path), known: lost ?? namesIn(path), lost: lost !== undefined, doc: text === undefined ? undefined : parseContent(text) })) : [];
  const { words, plain } = named(prompt, all.map(({ place }) => place), all.some(({ lost }) => lost));
  const ids = state.child ? [] : approvedIds(plain);
  const meant = all.filter(({ place, known, lost }) => (lost ? !ruledOut(known, words, all.map((one) => one.known)) : words.every((word) => place.toLowerCase().split(/[/ ]/).includes(word))));
  const [open, told]: [ApprovedText[], string[]] = [[], []];
  for (const post of files ? ids : []) {
    const unread = meant.filter(({ doc }) => !doc || doc.twice.includes(post));
    const hits = meant.flatMap(({ place, doc }) => [...(doc?.posts.values() ?? [])].filter((one) => normalizePostId(one.id) === post && one.stage === "master").map((one) => ({ place, post, print: print(approvedText(one)) })));
    const where = hits.map(({ place }) => place).join(" and ");
    if (hits.length === 1 && !unread.length) open.push(hits[0]);
    if (unread.length) told.push(`post ${post} is not open: ${unread.map(({ place }) => place || "the agency folder").join(", ")} cannot be read${unread.some(({ lost }) => !lost) ? " or has it twice" : ""}`);
    else if (hits.length !== 1) told.push(hits.length ? `post ${post} is not open: it stands at master in ${where}. Ask ${userName} which one, as "approve ${hits[0].place.replace("/", " ")} P${post.padStart(2, "0")}"` : `post ${post} is not open: none stands at master${words.length ? ` in ${words.join(" ")}` : ""}. Move it there first, then ask ${userName} again`);
  }
  if (ids.join(",") !== (state.approvedPosts ?? []).join(",")) session.patch(id, "content-band", "approvedPosts", ids);
  if (open.length || state.approvedTexts?.length) session.patch(id, "content-band", "approvedTexts", open);
  if (!ids.length) return undefined;
  if (!files) return `Content band: ${userName} approved post(s) ${ids.join(", ")} in their own message. Moving exactly these posts from master to approved is open for this turn only.`;
  const opened = open.length ? `${userName} approved ${open.map(({ place, post }) => `post ${post} of ${place}`).join(", ")} in their own message, with the text it has now. Moving exactly this from master to approved is open for this turn only.` : "";
  return `Content band: ${[opened, ...told.map((one) => `${one}.`)].filter(Boolean).join(" ")}`;
}
