/*
 * ---metadata---
 * type: app-source
 * @description: One attempt to close a session (audit S7, REL-07b): the end request, session_end, and the Stop gate (at most MAX_STOP_BLOCKS blocks per attempt, never in a child). Being let go by Stop and being closed are two things: `leftOpen` keeps what Stop last found open, and only an empty list is a confirmed close. Pure over the ports of EndDeps.
 * @layer: business
 * @depends: features/session/logic/changes.ts, features/session/logic/end.ts, features/session/logic/repo-state.ts, features/session/logic/ports.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: open work compared by files and commits, an earlier pass counts no more (REL-07b review 1)
 */
import type { SessionView } from "../../../kernel/index.ts";
import { settle } from "./changes.ts";
import { endProtocol, isWorkspaceTool, openWork, type OpenItem } from "./end.ts";
import type { EndDeps } from "./ports.ts";
import { at } from "./repo-state.ts";

/** Stop is blocked at most this many times per attempt, so a failing step can never trap the agent in a loop. */
export const MAX_STOP_BLOCKS = 3;

const NOT_PASSED = "session_end has not passed yet";

/** What still keeps the session from being closed. */
function openItems(deps: EndDeps, state: Readonly<SessionView>): OpenItem[] {
  const open = (state.touched ?? []).filter((repo) => !isWorkspaceTool(deps, repo)).flatMap((repo) => {
    // A record from before REL-04b proves no change of its own.
    const change = at(state.changes, repo);
    return change ? openWork(deps, repo, change) : [];
  });
  const lost = (repo: string, what: string) => open.push({ text: `${repo}: ${what}`, about: [`${repo}: not compared`], next: "run git status there by hand and tell the user what it says" });
  for (const { repo } of Object.values(state.watch?.files ?? {})) lost(repo, "a written file could not be compared, git failed; check it by hand");
  for (const repo of Object.keys(state.watch?.repos ?? {})) lost(repo, "the changes of a command could not be compared, git failed; check them by hand");
  if (!state.ended) {
    const has = (kind: string) => state.receipts?.some((one) => one.kind === kind);
    const first = [has("lesson") ? "" : "call experience_add", has("handoff") ? "" : "call handoff_write if work remains"].filter(Boolean);
    open.push({ text: NOT_PASSED, about: [NOT_PASSED], next: [...first, "call session_end with this session's id"].join(", then ") });
  }
  return open;
}

/** What makes an open list this one: the session's own files and commits in full, not the words it is told in. */
const aboutOf = (open: readonly OpenItem[]): string[] => open.flatMap(({ about }) => about).sort();

/** Is the session confirmed as closed, with nothing asked of it since? */
const isClosed = (state: Readonly<SessionView>): boolean => state.leftOpen?.length === 0;

/** The user asked to end. The same request over the same open list goes on with its attempt; any other one is a new attempt with nothing certified yet. */
export function onEndRequest(deps: EndDeps, id: string): string {
  if (isClosed(deps.session.read(id))) return "This session is already closed and nothing was asked of it since. Do not repeat the protocol; tell the user that it is closed.";
  settle(deps, id);
  const state = deps.session.read(id);
  const open = openItems(deps, state);
  if (state.ending && state.leftOpen && JSON.stringify(aboutOf(open)) === JSON.stringify(state.leftOpen)) {
    return `The session is still NOT closed, and the same is open as at the last request.\n\n${endProtocol(deps, id)}`;
  }
  deps.session.patch(id, "session", "ending", true);
  deps.session.patch(id, "session", "stopBlocks", 0);
  deps.session.patch(id, "session", "ended", undefined);
  deps.session.patch(id, "session", "leftOpen", undefined);
  return endProtocol(deps, id);
}

/** Any other prompt: after a confirmed close the session goes on, and its next close needs a lesson, a note and a session_end of its own. */
export function onOtherPrompt(deps: Pick<EndDeps, "session">, id: string): void {
  const state = deps.session.read(id);
  // Passed, but no Stop has judged it since: cut off, or a record of the hooks before leftOpen. It certifies nothing beyond that turn.
  if (state.ended && (!state.leftOpen || state.leftOpen.includes(NOT_PASSED))) deps.session.patch(id, "session", "ended", undefined);
  if (!isClosed(state)) return;
  // leftOpen last: until then a record that was cut off half way is still taken for closed and cleared again.
  for (const key of ["receipts", "ended", "ending", "stopBlocks", "leftOpen"] as const) deps.session.patch(id, "session", key, undefined);
}

/** Before session_end runs: what passed earlier counts no more, also when no answer of this call reaches the hook. */
export const beforeSessionEnd = (deps: Pick<EndDeps, "session">, id: string): void => deps.session.patch(id, "session", "ended", undefined);

/** After session_end: mark the session ended when the gate passed. */
export function onSessionEnd(deps: Pick<EndDeps, "session">, id: string, response: unknown): void {
  if (/\\?"ok\\?"\s*:\s*true/.test(typeof response === "string" ? response : JSON.stringify(response ?? ""))) {
    deps.session.patch(id, "session", "ended", true);
  }
}

/**
 * Stop gate (never in a child session): while an attempt runs, the agent may not stop until repositories are clean and
 * session_end passed. The last block hands over the summary; after it Stop lets go, and the attempt stays on record as not closed.
 */
export function onStop(deps: EndDeps, id: string): string | undefined {
  if (!deps.session.read(id).child) settle(deps, id);
  const state = deps.session.read(id);
  if (state.child || !state.ending || isClosed(state)) return undefined;
  const open = openItems(deps, state);
  const blocks = state.stopBlocks ?? 0;
  // After the last block only a full close is still noted; the list stays the one the user was told.
  if (open.length === 0 || blocks < MAX_STOP_BLOCKS) deps.session.patch(id, "session", "leftOpen", aboutOf(open));
  if (open.length === 0 || blocks >= MAX_STOP_BLOCKS) return undefined;
  deps.session.patch(id, "session", "stopBlocks", (now) => (now ?? 0) + 1);
  if (blocks + 1 < MAX_STOP_BLOCKS) {
    return `Session end protocol is not finished:\n${open.map(({ text }) => `- ${text}`).join("\n")}\nFinish these steps. If one cannot be done (for example a push is rejected), tell the user why.`;
  }
  return `The session is NOT closed, and this is the last reminder; Stop lets it go now:\n${open.map(({ text, next }) => `- ${text}\n  Next: ${next}`).join("\n")}\nDo what you may. Then tell the user, in their language, that the session is not closed, what is open and the next step for each.`;
}
