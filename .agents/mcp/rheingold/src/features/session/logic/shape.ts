/*
 * ---metadata---
 * type: app-source
 * @description: Runtime shape of a stored session record: checkedState parses the JSON and throws when it is no object or a known field has another type, so a malformed value never reaches a permission check (GAT-01b review 1, F5).
 * @layer: business
 * @depends: kernel/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: approvedTexts (REL-11a)
 */
import type { SessionView } from "../../../kernel/index.ts";

type Check = (value: unknown) => boolean;

const text: Check = (v) => typeof v === "string";
const flag: Check = (v) => typeof v === "boolean";
const count: Check = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0;
const listOf = (item: Check): Check => (v) => Array.isArray(v) && v.every(item);
const record = (fields: Record<string, Check>): Check => (v) =>
  typeof v === "object" && v !== null && Object.entries(fields).every(([key, check]) => check((v as Record<string, unknown>)[key]));
const mapOf = (item: Check): Check => (v) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every(item);
const maybe = (item: Check): Check => (v) => v === undefined || item(v);
const repoState = record({ tips: listOf(text), files: mapOf(text) });

/** Notes for the end of the session, no authority: in another form (an older version of the hooks wrote it) they are dropped alone, persona and all else stay. */
const NOTES: ReadonlySet<string> = new Set(["changes", "watch", "leftOpen", "receipts"]);

const SHAPE: Readonly<Record<keyof SessionView, Check>> = {
  persona: text,
  firstPrompt: text,
  touched: listOf(text),
  changes: mapOf(record({ tips: listOf(text), files: mapOf(record({ first: text, last: text })), commits: listOf(text), unsure: maybe(listOf(text)) })),
  watch: record({ files: maybe(mapOf(record({ repo: text, name: text, state: repoState }))), repos: maybe(mapOf(record({ state: repoState, calls: listOf(text) }))) }),
  ending: flag,
  stopBlocks: count,
  ended: flag,
  leftOpen: listOf(text),
  receipts: listOf(record({ kind: (v) => v === "lesson" || v === "handoff", project: text, item: maybe(text), file: text })),
  child: flag,
  profileUnlocked: flag,
  archApproved: flag,
  archTouched: listOf(text),
  generateApproved: flag,
  routeSwitch: record({ family: (v) => ["Claude", "GPT", "Gemini", "Free"].includes(v as string), route: text }),
  approvedPosts: listOf((v) => typeof v === "string" && /^\d+$/.test(v)),
  approvedTexts: listOf(record({ place: text, post: text, print: text })),
  turn: text,
  personaAsked: listOf(text),
  begun: record({ provider: text, model: text }),
  mode: text,
  previousPersona: text,
  pendingSpawns: listOf(record({ type: text, model: text, task: text, before: text, at: (v) => typeof v === "number" })),
  gateTask: text,
  gateCalls: listOf(text),
  gateSeen: flag,
  testsApproved: listOf(text)
};

export function checkedState(json: string | undefined): SessionView {
  if (json === undefined) return {};
  const state = JSON.parse(json) as unknown;
  if (typeof state !== "object" || state === null || Array.isArray(state)) throw new Error("the record is no object");
  for (const [key, check] of Object.entries(SHAPE)) {
    const value = (state as Record<string, unknown>)[key];
    if (value !== undefined && !check(value) && NOTES.has(key)) delete (state as Record<string, unknown>)[key];
    else if (value !== undefined && !check(value)) throw new Error(`the field ${key} has the wrong type`);
  }
  return state as SessionView;
}
