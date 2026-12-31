/*
 * ---metadata---
 * type: app-source
 * @description: Is the gate engine complete where agents work? One line per part that is missing: both registrations, the hook events of the four hosts, their server entry, the Codex approvals, the roles and checks of the config, and servers older than the code. Pure: scripts/gate-coverage.ts reads what is judged here; nothing in the runtime uses it.
 * @layer: business
 * @depends: kernel/ports.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */
import type { Paths } from "../../../kernel/index.ts";

export interface Deployment {
  /** Ids of the hook rules in their order. */
  rules: readonly string[];
  /** The gate tools are in the tool list. */
  tools: boolean;
  /** Text of a workspace file, undefined when it cannot be read. */
  text: (path: string) => string | undefined;
  /** The program is there and can be started. */
  program: (path: string) => boolean;
  /** `gates` of the config as the server reads it: what is not usable is left out. */
  gates: { roles?: Readonly<Record<string, readonly string[]>>; checks?: Readonly<Record<string, unknown>> };
  /** Running servers of this workspace, in milliseconds; undefined when they could not be listed. */
  servers: readonly { pid: number; started: number }[] | undefined;
  /** When what a server takes in at its start was last put in place: its code and the config. */
  changed: number;
}

/** The tools a spawned child may call; Codex runs only approved ones in a child, and asks the user for the others in a session. */
export const CHILD_TOOLS = ["gate_status", "gate_submit_ux", "gate_submit_review"] as const;
export const HOOK = ".agents/mcp/rheingold/src/hook.ts";
export const SERVER = ".agents/mcp/rheingold/src/server.ts";
const ROLES = ["planner", "developer", "reviewer", "ux"];

/** Where each host has its hooks and its servers, the events the rule needs, and the folder a relative command starts in. */
export const HOST_FILES = [
  { host: "claude", hooks: ".claude/settings.json", servers: ".mcp.json", events: ["UserPromptSubmit", "PreToolUse"], base: "." },
  { host: "codex", hooks: ".codex/hooks.json", servers: ".codex/config.toml", events: ["UserPromptSubmit", "PreToolUse"], base: "." },
  { host: "cursor", hooks: ".cursor/hooks.json", servers: ".cursor/mcp.json", events: ["beforeSubmitPrompt", "preToolUse", "beforeShellExecution"], base: "." },
  { host: "agy", hooks: ".agents/hooks.json", servers: "~/.gemini/config/mcp_config.json", events: ["PreInvocation", "PreToolUse"], base: ".agents" }
] as const;

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);

function parse(text: string): Json | undefined {
  try {
    return object(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** The commands of an event that see every call: one behind a matcher misses tools. agy names each set of hooks, the others have one. */
function commands(json: Json, event: string, host: string): string[] {
  const groups = (host === "agy" ? Object.values(json).map(object) : [object(json.hooks)]).flatMap((hooks) => list(hooks[event]));
  return groups.filter((g) => [undefined, "", "*"].includes(g.matcher as string | undefined))
    .flatMap((g) => (Array.isArray(g.hooks) ? list(g.hooks) : [g])).filter((h) => (h.type ?? "command") === "command").map((h) => String(h.command ?? ""));
}

const NODE = /(?:^|\/)node$/;
const STRIP = "--experimental-strip-types";

/** The whole command is node running the hook entry of this workspace for this host; any other form is one to look at. */
function runs(paths: Paths, program: Deployment["program"], command: string, host: string, base: string): boolean {
  const found = /^(\S+) --experimental-strip-types (?:"([^"]+)"|(\S+)) (\w+)$/.exec(command.trim());
  if (!found || !NODE.test(found[1]) || !program(found[1]) || found[4] !== host) return false;
  const file = (found[2] ?? found[3]).replace(/^\$(?:CLAUDE_PROJECT_DIR|\{CLAUDE_PROJECT_DIR\})/, paths.root);
  return paths.resolve(paths.root, base, file) === paths.resolve(paths.root, HOOK);
}

/** The table of a TOML file, without its comments; "" when it is not there. */
function table(toml: string, name: string): string {
  const lines = toml.split("\n").map((line) => (/^(?:[^"#]|"[^"]*")*/.exec(line)?.[0] ?? "").trim().replace(/^([\w-]+)\s*=\s*/, "$1 = ")).filter(Boolean);
  const at = lines.indexOf(`[${name}]`);
  if (at < 0) return "";
  const end = lines.findIndex((line, i) => i > at && line.startsWith("["));
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n");
}

/** How a host starts the server: the command and its words; nothing when the entry is switched off. */
function entry(host: string, text: string): { command?: unknown; args?: unknown } {
  if (host !== "codex") {
    const own = object(object(parse(text)?.mcpServers).rheingold);
    return own.disabled === true ? {} : own;
  }
  const own = table(text, "mcp_servers.rheingold");
  const args = /^args = (\[[^\]]*\])/m.exec(own)?.[1];
  return /^enabled = false$/m.test(own) ? {} : { command: /^command = "([^"]*)"$/m.exec(own)?.[1], args: object(parse(`{"args":${args ?? "[]"}}`)).args };
}

/** The servers in the output of `ps -o pid=,lstart=,command=`. */
export const serversOf = (ps: string, server: string): { pid: number; started: number }[] =>
  ps.split("\n").filter((line) => line.trimEnd().endsWith(` ${server}`)).map((line) => {
    const [, pid, started] = /^\s*(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)/.exec(line) ?? [];
    return { pid: Number(pid), started: Date.parse(started) };
  });

/** What is missing, in words for the user; empty = complete. */
export function missingParts(d: Deployment, paths: Paths): string[] {
  const missing: string[] = [];
  const need = (there: boolean, what: string) => void (there || missing.push(what));
  need(d.tools, "tools: gateTools is not in TOOL_GROUPS (src/plugins.ts)");
  const at = d.rules.indexOf("gates");
  need(at >= 0, "rule: gatesHook is not in HOOK_RULES (src/plugins/hooks.ts)");
  need(at < 0 || (d.rules.includes("session-gate") && d.rules.indexOf("session-gate") < at), "rule: gates has to stand after session-gate");

  const server = paths.resolve(paths.root, SERVER);
  for (const { host, hooks, servers, events, base } of HOST_FILES) {
    const text = d.text(hooks);
    const json = text === undefined ? {} : parse(text);
    if (text === undefined || !json) need(false, `${host}: ${hooks} cannot be read`);
    else for (const event of events) need(commands(json, event, host).some((c) => runs(paths, d.program, c, host, base)), `${host}: ${hooks} does not send every ${event} to ${HOOK}`);

    const config = d.text(servers) ?? "";
    const { command, args } = entry(host, config);
    need(NODE.test(String(command)) && d.program(String(command)) && JSON.stringify(args) === JSON.stringify([STRIP, server]), `${host}: ${servers} does not start ${SERVER}`);
    if (host === "codex") for (const tool of CHILD_TOOLS) need(/^approval_mode = "approve"$/m.test(table(config, `mcp_servers.rheingold.tools.${tool}`)), `codex: ${tool} has no approval_mode = "approve", a child cannot call it`);
  }

  for (const file of [".claude/settings.json", ".claude/settings.local.json"]) need(parse(d.text(file) ?? "{}")?.disableAllHooks !== true, `claude: ${file} switches all hooks off (disableAllHooks)`);
  for (const role of ROLES) need(Boolean(d.gates.roles?.[role]?.length), `config: gates.roles names no ${role}`);
  need(Object.keys(d.gates.checks ?? {}).length > 0, "config: gates.checks names no repo with a usable command");

  if (!d.servers) need(false, "servers: the running servers could not be listed");
  for (const { pid, started } of d.servers ?? []) need(started >= d.changed, `servers: process ${pid} started before the last change of the code or the config; restart its session`);
  return missing;
}
