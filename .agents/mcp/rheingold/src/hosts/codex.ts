/*
 * ---metadata---
 * type: app-source
 * @description: Codex host boundary: rewrites Codex hook payloads (shell tools, apply_patch) into the Claude-shaped payloads the existing checks know; replies use the Claude wire format, which Codex shares. Path resolution and the before-text come in as HostDeps.
 * @layer: backend
 * @depends: kernel/types.ts, kernel/ports.ts, kernel/patch-text.ts, hosts/engine.ts, hosts/reply.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the whole patch is judged before any effect (REL-04b, H2)
 */
import { deny, parsePatch, patchedFiles, type HostDeps, type Outcome, type Payload } from "../kernel/index.ts";
import type { Phase } from "./engine.ts";
import { mergeOutcomes } from "./reply.ts";

/** Codex shell tool names (several Codex versions); all become the Claude "Bash" tool. */
const SHELL = new Set(["bash", "shell", "local_shell", "exec_command", "unified_exec", "container.exec", "exec"]);
const PATCH = new Set(["apply_patch", "applypatch", "edit"]);

/** A command given as a string, an argv array (["bash", "-lc", "..."]) or under `cmd`. */
function commandText(input: Record<string, unknown>): string | undefined {
  const raw = input.command ?? input.cmd;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const parts = raw.map(String);
    const flag = parts.findIndex((p) => p === "-lc" || p === "-c");
    return flag >= 0 && parts[flag + 1] !== undefined ? parts.slice(flag + 1).join(" ") : parts.join(" ");
  }
  return undefined;
}

/** Every different patch text in the input: Codex sends one, in `command`; its place and depth differ by version. */
function patchTexts(input: unknown): string[] {
  const found = new Set<string>();
  // Level by level, not by calling itself: a deeply nested input would end the hook, and with it every check.
  for (let level: unknown[] = [input]; level.length; ) {
    for (const value of level) if (typeof value === "string" && value.includes("*** Begin Patch")) found.add(value);
    level = level.flatMap((value) => (value && typeof value === "object" ? Object.values(value) : []));
  }
  return [...found];
}

/** What one Codex event stands for. `problem` = the patch cannot be read or does not fit the files, so its result is unknown. */
export interface CodexCall {
  payloads: Payload[];
  problem?: string;
}

/**
 * Claude-shaped payloads for one Codex payload. A patch becomes one Write per file it touches: before the tool runs with
 * the exact text the file will have, a deleted file or the source of a move without content and as a Delete, so the path
 * rules (profile lock, route table) and the content band apply to it. After the tool the files are named without content: they are already changed.
 */
export function fromCodex(root: string, payload: Payload, deps: HostDeps): CodexCall {
  const tool = (payload.tool_name ?? "").toLowerCase();
  const input = payload.tool_input ?? {};
  if (SHELL.has(tool)) {
    const command = commandText(input);
    return { payloads: [{ ...payload, tool_name: "Bash", tool_input: command === undefined ? input : { ...input, command } }] };
  }
  const [patch, second] = PATCH.has(tool) ? patchTexts(input) : [];
  if (patch === undefined) return { payloads: [payload], ...(tool === "edit" || !PATCH.has(tool) ? {} : { problem: "it holds no patch text" }) };
  // Which of two Codex applies is its own business; a check of the wrong one proves nothing.
  if (second !== undefined) return { payloads: [payload], problem: "it holds two different patch texts" };
  const full = (path: string): string => deps.paths.resolve(payload.cwd ?? root, path);
  const write = (path: string, content?: string): Payload => ({ ...payload, tool_name: "Write", tool_input: content === undefined ? { file_path: path } : { file_path: path, content } });
  let named: string[] = [];
  try {
    const files = parsePatch(patch);
    named = [...new Set(files.flatMap((file) => (file.kind === "update" && file.moveTo !== undefined ? [file.path, file.moveTo] : [file.path])).map(full))];
    if (!isPre(payload)) return { payloads: named.map((path) => write(path)) };
    // Some rules know a deletion by its name, others only a write: a file that goes is shown to both.
    const gone = (path: string): Payload => ({ ...write(path), tool_name: "Delete" });
    const shown = (path: string, text?: string) => (text === undefined ? [write(path), gone(path)] : [write(path, text)]);
    // The rules compare paths as they are written, so a path through a link is shown as the real one too.
    return { payloads: patchedFiles(files, full, deps.snapshot.before, deps.fileAt).flatMap(({ path, real, text }) => [path, ...(real === path ? [] : [real])].flatMap((one) => shown(one, text))) };
  } catch (error) {
    return { payloads: named.length ? named.map((path) => write(path)) : [payload], problem: error instanceof Error ? error.message : String(error) };
  }
}

const isPre = (payload: Payload): boolean => (payload.hook_event_name ?? "PreToolUse").toLowerCase() === "pretooluse";

/**
 * Runs the rules on every part of a Codex event; the first denial wins. The whole patch is judged before any part takes
 * effect, so a denied file leaves no trace of the others. A patch whose result is unknown is denied: a check that is
 * skipped would let it hide a removed header, and Codex refuses such a patch itself.
 */
export function runCodex(root: string, payload: Payload, deps: HostDeps, handle: (payload: Payload, phase?: Phase) => Outcome): Outcome {
  const { payloads, problem } = fromCodex(root, payload, deps);
  if (!isPre(payload)) return mergeOutcomes(payloads.map((one) => handle(one)));
  const judged = mergeOutcomes(payloads.map((one) => handle(one, "check")));
  if (judged.kind === "verdict" && !judged.verdict.allow) return judged;
  if (problem) return { ...judged, kind: "verdict", verdict: deny(`The patch cannot be checked: ${problem}. Read the file again and send a patch that fits it.`) };
  return mergeOutcomes([judged, ...payloads.map((one) => handle(one, "effects"))]);
}
