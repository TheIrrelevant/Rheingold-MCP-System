/*
 * ---metadata---
 * type: app-source
 * @description: Spawn routing facts (ADR 0017, 0018), pure: the provider of a child model id (codex/, claude/, gemini/ -> google, else none), the budget cell per provider, and the shell-spawn check that sends `claude -p` / `codex exec` / `agy -p` to spawn_agent so every child is logged.
 * @layer: business
 * @depends: features/spawn/logic/budget.ts, .agents/mcp/rheingold/adr/0017-spawn-codex-claude.md
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: no guard for Pi, the program is gone (PIR-02)
 */
import { weeklyCell, type Usage } from "./budget.ts";

/** `none`: refused before a provider was picked. */
export type ChildProvider = "none" | "codex" | "claude" | "google";

/** Provider of a model id as spawn_agent routes it; a bare "codex" / "claude" alias counts too. */
export function providerOf(model: string | undefined): ChildProvider {
  const m = (model ?? "").trim().toLowerCase();
  if (m === "codex" || m.startsWith("codex/")) return "codex";
  if (m === "claude" || m.startsWith("claude/")) return "claude";
  if (m === "gemini" || m.startsWith("gemini/")) return "google";
  return "none";
}

/** The "weekly before / after" cell: the ChatGPT plan for Codex, the Google plan for agy, the Claude weekly percent for Claude. */
export function budgetCell(provider: ChildProvider, usage: Usage): string {
  if (provider === "claude") return weeklyCell(usage);
  if (provider === "google") return "google plan";
  return provider === "codex" ? "chatgpt plan" : "n/a";
}

const WRAPPERS = new Set(["env", "nohup", "time", "command", "exec", "sudo"]);

/** Command words of one shell segment after wrappers (env VAR=x, env -u X, timeout 60, nohup). */
function commandWords(segment: string): string[] {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) i += 1;
    else if (WRAPPERS.has(w)) i += 1;
    else if (w === "-u" && i > 0 && words[i - 1] === "env") i += 2;
    else if (w === "timeout" ) i += 2;
    else if (w.startsWith("-") && i > 0 && WRAPPERS.has(words[i - 1])) i += 1;
    else break;
  }
  return words.slice(i);
}

/** Why a shell command must go through spawn_agent, or undefined (ADR 0017, rule 6). */
/** The command without heredoc bodies and quoted strings: text there is data (a file, a commit message), not a command. */
export function codeOnly(command: string): string {
  const noHeredoc = command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, "<<heredoc");
  return noHeredoc.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");
}

export function shellSpawn(command: string): string | undefined {
  for (const segment of codeOnly(command).split(/[;&|\n]|\$\(|`/)) {
    const [bin, ...args] = commandWords(segment);
    const name = bin?.replace(/^["']|["']$/g, "").split("/").pop();
    if (name === "claude" && args.some((a) => a === "-p" || a === "--print")) return "claude -p";
    if (name === "codex" && args.find((a) => !a.startsWith("-")) === "exec") return "codex exec";
    if (name === "agy" && args.some((a) => a === "-p" || a === "--print" || a === "--prompt" || a.startsWith("--prompt="))) return "agy -p";
  }
  return undefined;
}

export function shellSpawnReason(found: string): string {
  return `Spawn route: \`${found}\` starts an unlogged child agent. Use the rheingold tool spawn_agent with a family model id: "claude/<alias>", "gpt/<model>" or "gemini/<model>" (spawn_models lists them); every run is logged there. The user can still run it with "!".`;
}
