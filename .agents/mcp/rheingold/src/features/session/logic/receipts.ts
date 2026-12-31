/*
 * ---metadata---
 * type: app-source
 * @description: Receipts of the lessons and handoff notes a session saved (audit S5, REL-07a). The hook sees session and answer of every call, the MCP server does not know who calls; so the hook notes each success in the session's own record, and session_end judges by the records of the session it names. No date and no other session plays a part.
 * @layer: business
 * @depends: kernel/types.ts, kernel/hook-rule.ts, features/session/logic/close.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a lesson is looked up too (REL-07a review 2)
 */
import { NO_SESSION, type SessionReceipt, type ToolEvent, type Verdict } from "../../../kernel/index.ts";
import type { GateResult } from "./close.ts";
import type { EndDeps } from "./ports.ts";

/** Of each kind the newest count; more are never needed. */
const MOST = 50;
/** The two saving tools as the hosts name rheingold tools; a tool of another server is none. */
const SAVES = /^(?:(?:mcp_+)?rheingold[^a-z]+|MCP:)(experience_add|handoff_write)$/i;
const FOLDER = { lesson: ".agents/experience/", handoff: ".agents/handoff/" } as const;

type Fields = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The objects in a tool's answer, however the host wraps it: content blocks, JSON as text, text around the JSON. */
function objects(value: unknown, depth = 0): Fields[] {
  if (depth > 6) return [];
  if (typeof value === "string") {
    const json = value.slice(value.indexOf("{"), value.lastIndexOf("}") + 1);
    try {
      return json ? objects(JSON.parse(json), depth + 1) : [];
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value.flatMap((one) => objects(one, depth + 1));
  if (typeof value !== "object" || value === null) return [];
  const { content, text: inner, result, structuredContent } = value as Fields;
  return [value as Fields, ...[content, inner, result, structuredContent].flatMap((one) => objects(one, depth + 1))];
}

/** A tool call as its hook event tells it. */
type Call = Pick<ToolEvent, "session" | "tool" | "input" | "host">;

/**
 * After a tool: a receipt when it saved a lesson or a note. Only the saved file in the answer proves it. agy sends no
 * answer: there the file is looked up now, because later another session may replace the note.
 */
export function noteReceipt(deps: Pick<EndDeps, "session" | "lessonOf" | "noteOf">, { session: id, tool, input, host }: Call, response: unknown): void {
  const name = SAVES.exec(tool)?.[1].toLowerCase();
  const project = text(input.project);
  if (!name || !project) return;
  const kind = name === "experience_add" ? "lesson" : "handoff";
  const answer = objects(response);
  if (answer.some((one) => one.isError === true || one.is_error === true || Boolean(one.error))) return;
  const item = text(input.item);
  const silent = host === "agy" && answer.some((one) => one.ok === true);
  const file = answer.map((one) => text(one.file)).find((path) => path.startsWith(FOLDER[kind])) ?? (silent ? (kind === "lesson" ? deps.lessonOf?.(project, text(input.lesson)) : deps.noteOf?.(project, item, id)) : undefined);
  if (!file) return;
  const receipt: SessionReceipt = { kind, project, ...(item ? { item } : {}), file };
  const print = JSON.stringify(receipt);
  // A host can report one call twice (Cursor), and a note is written again.
  deps.session.patch(id, "session", "receipts", (now = []) => {
    const same = now.filter((one) => one.kind === kind && JSON.stringify(one) !== print);
    return [...now.filter((one) => one.kind !== kind), ...same.slice(1 - MOST), receipt];
  });
}

/** Before session_end: it judges by the session it names, so that has to be the caller's own. */
export function checkCloser(id: string, input: Readonly<Fields>): Verdict {
  if (id === NO_SESSION) return { allow: false, reason: "This host sent no session id, so nothing shows what this session saved and session_end cannot certify it. Tell the user (rule session-gate, session_end)." };
  if (input.session === id) return { allow: true };
  return { allow: false, reason: `session_end closes the session it names. Call it again with session "${id}" and the same remaining (rule session-gate, session_end).` };
}

/** session_end for a named session: a lesson of its own, and a note of its own when work remains. */
export function certify(receipts: readonly SessionReceipt[], remaining: boolean): GateResult & { receipts?: SessionReceipt[] } {
  const again = "then call session_end again. If it was saved in this session and still does not count, the hooks did not see the call: tell the user, do not save it a third time.";
  if (!receipts.some(({ kind }) => kind === "lesson")) {
    return { ok: false, reason: `No lesson of this session is on record. Call experience_add with a Do or Do Not lesson, ${again}` };
  }
  if (remaining && !receipts.some(({ kind }) => kind === "handoff")) {
    return { ok: false, reason: `Work is left for the next session and no handoff note of this session is on record. Call handoff_write (done, open, next), ${again}` };
  }
  return { ok: true, reason: "The lesson of this session is recorded. Session can close.", receipts: [...receipts] };
}
