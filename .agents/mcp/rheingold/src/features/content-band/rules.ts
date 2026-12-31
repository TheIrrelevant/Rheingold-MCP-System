/*
 * ---metadata---
 * type: app-source
 * @description: Hook rule of the content band: any write to a monthly content file (Write, Edit-like, Delete, shell; Cursor shell hook too) passes only for the section owner with a new signature and the stage rules. bandVerdict and writerOf moved from hooks/pre-checks.ts.
 * @layer: backend
 * @depends: features/content-band/logic/approval.ts, features/content-band/logic/band.ts, features/content-band/logic/shell.ts, kernel/hook-rule.ts, kernel/shell-command.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the folder of the call and the content files for the shell check (GFU-09)
 */
import { folderOf, SHELL_TOOLS, type EditSnapshot, type HookRule, type Paths, type Payload, type SessionPort, type Verdict } from "../../kernel/index.ts";
import { normalizePostId, onApprovalPrompt, placeOf, type ContentFiles } from "./logic/approval.ts";
import { checkBand, type BandRoles } from "./logic/band.ts";
import type { Post } from "./logic/parse.ts";
import { checkBandCommand } from "./logic/shell.ts";
import { approvedText } from "./logic/text.ts";

export interface BandRuleDeps {
  paths: Paths;
  snapshot: EditSnapshot;
  session: SessionPort;
  roles: BandRoles;
  /** Name of the agency lead in deny texts. */
  lead: string;
  /** The user's name in approval texts. */
  userName: string;
  /** Path of a monthly content file / its name inside a command. */
  contentFile: RegExp;
  contentName: RegExp;
  /** All monthly content files, and a print of a text: what an approval is bound to. */
  files: ContentFiles;
  print(text: string): string;
  /** The time now, in ms. */
  now(): number;
  personaExists(id: string): boolean;
  applyEdit(path: string, oldText: string, newText: string, all: boolean): string | undefined;
}

const ALLOW: Verdict = { allow: true };
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
/** Edit-like tools per host (Claude Edit, Cursor StrReplace). */
const EDIT_TOOLS = new Set(["Edit", "StrReplace", "search_replace"]);
const DELETE_TOOLS = new Set(["Delete", "delete_file"]);
/** Write tools whose result the band cannot compute; they may not touch a content file. */
const OTHER_WRITES = new Set(["MultiEdit", "NotebookEdit", "EditNotebook", "edit_file", "ApplyPatch", "apply_patch"]);
const RULES = "Rules: MEMORY.md, Content band.";

/**
 * The persona doing a write. A Claude sub-agent is known by its agent_type (spawn it with subagent_type = persona id);
 * an untyped sub-agent is unknown. Otherwise the session persona (main session, or a Cursor child via its marker).
 */
export function writerOf(deps: BandRuleDeps, session: string, payload: Payload): string | undefined {
  const type = payload.agent_type;
  if (type && /^[a-z0-9-]+$/.test(type) && deps.personaExists(type)) return type;
  if (payload.agent_id) return undefined;
  return deps.session.read(session).persona;
}

function targetPath(paths: Paths, payload: Payload): string | undefined {
  const raw = text(payload.tool_input?.file_path) ?? text(payload.tool_input?.path);
  return raw === undefined ? undefined : paths.isAbsolute(raw) ? raw : paths.resolve(payload.cwd ?? paths.root, raw);
}

export function bandVerdict(deps: BandRuleDeps, session: string, payload: Payload): Verdict {
  const tool = payload.tool_name ?? "";
  const input = payload.tool_input ?? {};
  const command = text(input.command) ?? payload.command;
  if (command !== undefined && (SHELL_TOOLS.has(tool) || payload.tool_name === undefined)) return checkBandCommand(deps.contentName, command, { paths: deps.paths, folders: [deps.paths.resolve(payload.cwd ?? deps.paths.root, folderOf(input))], files: () => deps.files().map(({ path }) => path) });
  const path = targetPath(deps.paths, payload);
  if (!path || !deps.contentFile.test(path)) return ALLOW;
  if (OTHER_WRITES.has(tool)) return { allow: false, reason: `Content band: ${tool} cannot be checked on a content file; use Edit or Write. ${RULES}` };
  if (tool !== "Write" && !EDIT_TOOLS.has(tool) && !DELETE_TOOLS.has(tool)) return ALLOW;
  const before = deps.snapshot.before(path) ?? "";
  const oldText = text(input.old_string);
  const newText = text(input.new_string);
  if (EDIT_TOOLS.has(tool) && (oldText === undefined || newText === undefined)) {
    return { allow: false, reason: `Content band: ${tool} input not readable on a content file; use Edit or Write. ${RULES}` };
  }
  const after = DELETE_TOOLS.has(tool)
    ? ""
    : tool === "Write"
      ? text(input.content)
      : deps.applyEdit(path, oldText ?? "", newText ?? "", input.replace_all === true);
  // An edit that cannot apply fails in the tool itself.
  if (after === undefined) return ALLOW;
  const { approvedPosts: posts = [], approvedTexts = [] } = deps.session.read(session);
  const place = placeOf(path).toLowerCase();
  const isText = (post: Post) => approvedTexts.some((one) => one.place.toLowerCase() === place && one.post === normalizePostId(post.id) && one.print === deps.print(approvedText(post)));
  return checkBand(deps.roles, before, after, writerOf(deps, session, payload), deps.lead, { posts, userName: deps.userName, isText }, deps.now());
}

export function contentBandRule(deps: BandRuleDeps): HookRule {
  return {
    id: "content-band",
    description: "monthly content files accept only owner sections with a new signature block; stage moves by stage owners; master -> approved only for posts the user approved this turn",
    onPrompt: (ev) => onApprovalPrompt(deps.session, deps.userName, ev.session, ev.prompt, deps.files, deps.print),
    onPreTool: (ev) => bandVerdict(deps, ev.session, ev.payload),
    onShell: (ev) => bandVerdict(deps, ev.session, ev.payload)
  };
}
