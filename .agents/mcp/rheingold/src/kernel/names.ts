/*
 * ---metadata---
 * type: app-source
 * @description: Display names for personas from Config.personaNames (falling back to the id), and the persona names of the three modes; the names the hosts give the tools that open a session, the writing tools, the gate tools and the folder of a command. Pure.
 * @layer: shared
 * @depends: kernel/ports.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: plainTool (GFU-01)
 */
import type { Config } from "./ports.ts";

type Names = Pick<Config, "personaNames" | "modes">;

/** The name prompts use for a persona: Config.personaNames, else the id itself. */
export function personaName(config: Pick<Config, "personaNames">, id: string): string {
  return config.personaNames[id] ?? id;
}

/** The persona name of a mode (Config.modes), or `fallback` when the mode has no persona. */
export function modePersonaName(config: Names, mode: string, fallback: string): string {
  const id = config.modes[mode];
  return id ? personaName(config, id) : fallback;
}

/** Persona names of the agency, creative and pennybacker modes. */
export function modeNames(config: Names): { agency: string; creative: string; pennybacker: string } {
  return {
    agency: modePersonaName(config, "agency", "the agency lead"),
    creative: modePersonaName(config, "creative", "the creative researcher"),
    pennybacker: modePersonaName(config, "pennybacker", "the economist")
  };
}

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** The names under which Cursor (`project-0-<folder>-<server>`) and Antigravity (`rheingold_<server>`, plugin and server) list the servers of this workspace. */
const PLUGIN = "rheingold_";
const PROJECT = /^project-\d+-/;
/** The plain name `mcp__<server>__<tool>` of a tool under a listed name; every other name as it is. `folder`: that of the workspace, compared as text, so no name of a folder can make it throw. */
export function plainTool(name: string, folder: string): string {
  // A host may send anything as the name.
  const end = typeof name === "string" && name.startsWith("mcp__") ? name.indexOf("__", 6) : -1;
  const [listed, tool] = end < 0 ? ["", ""] : [name.slice(5, end), name.slice(end + 2)];
  const project = PROJECT.exec(listed)?.[0] ?? "";
  const before = project && listed.startsWith(`${project}${folder}-`) ? `${project}${folder}-` : listed.startsWith(PLUGIN) ? PLUGIN : "";
  const server = listed.slice(before.length);
  // A server without a letter is none of ours; the patterns below take `rheingold_9__` for the server and a separator.
  const ours = /^[a-z0-9-]+$/.test(server) && /[a-z]/.test(server) && !/^-|-$/.test(server);
  return before && ours && /^[\w-]+$/.test(tool) && !tool.includes("__") ? `mcp__${server}__${tool}` : name;
}

/** The gate tools that write under the caller's name, as the hosts name rheingold tools; a tool of another server is none. */
const GATE_WRITES = /^(?:(?:mcp_+)?rheingold[^a-z]+|MCP:)(gate_open|gate_request_transition|gate_submit_ux|gate_submit_review|gate_submit_fix)$/i;
/** The bare name of a writing gate tool, or undefined. */
export const gateCall = (tool: string): string | undefined => GATE_WRITES.exec(tool)?.[1].toLowerCase();

/** The rheingold tools that start a session or only read, with the server in front as the hosts write it: nothing else stands between the two. */
const STARTS = /^(?:mcp__(?:[A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*[-_])?rheingold__|mcp_rheingold_|rheingold(?:__?|[./:-])|MCP:)?(?:session_begin|persona_select|handoff_read|experience_search|calendar_read|tool_info|spawn_models|spawn_status|spawn_log|gate_status|agency_brands|ideas_catalog|money_catalog)$/;
/** True for a rheingold tool that is open before a persona is chosen, as the hosts name it. Cursor names no server. */
export const opensSession = (tool: string): boolean => STARTS.test(tool);

/** The tools of all hosts that write the file they name. */
export const FILE_WRITES = /^(?:Write|Edit|MultiEdit|NotebookEdit|EditNotebook|StrReplace|Delete|search_replace|edit_file|delete_file)$/;

/** Codex, Cursor and agy give a command its own folder, each under another name. */
export const folderOf = (input: Readonly<Record<string, unknown>>): string => text(input.workdir) ?? text(input.working_directory) ?? text(input.Cwd) ?? "";
