/*
 * ---metadata---
 * type: app-source
 * @description: Hook rules of the session feature. session-gate: SessionStart protocol, child marking, the tool gate, persona_select. session-flow: end request or protocol context on a prompt, what each write and shell command changed, session_end, the Stop gate. config-warning: a prompt note while the workspace config is missing or broken.
 * @layer: backend
 * @depends: features/session/logic/gate.ts, features/session/logic/select.ts, features/session/logic/identity.ts, features/session/logic/end.ts, features/session/logic/attempt.ts, features/session/logic/changes.ts, features/session/logic/ports.ts, kernel/hook-rule.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: protocol and refusal know the host (GFU-01)
 */
import { ALLOW, FILE_WRITES, folderOf, gateCall, SHELL_TOOLS, type HookRule, type Payload, type ToolEvent } from "../../kernel/index.ts";
import { afterShell, afterWrite, beforeShell, beforeWrite } from "./logic/changes.ts";
import { brokenShellVerdict, brokenToolVerdict } from "./logic/broken-config.ts";
import { beforeSessionEnd, onEndRequest, onOtherPrompt, onSessionEnd, onStop } from "./logic/attempt.ts";
import { isEndRequest } from "./logic/end.ts";
import { gateTool, markChild, onPrompt, protocol } from "./logic/gate.ts";
import type { BrokenConfig, EndDeps, GateDeps } from "./logic/ports.ts";
import { checkAuthor, noteBegin } from "./logic/identity.ts";
import { certify, checkCloser, noteReceipt } from "./logic/receipts.ts";
import { checkSwitch, notePersonas, onPersonaTool } from "./logic/select.ts";

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** Tells tool calls that run at the same time apart; from a host that names none, by what they run. */
const callOf = (ev: ToolEvent): string => text((ev.payload as Record<string, unknown>).tool_use_id) ?? `${folderOf(ev.input)}\n${text(ev.input.command) ?? ""}`;

/** The tool's answer under the name each host uses; undefined when the host sends none. */
const responseOf = (payload: Payload): unknown => payload.tool_response ?? payload.tool_output ?? payload.result_json;

export function sessionGateRule(gate: GateDeps): HookRule {
  return {
    id: "session-gate",
    description: "every tool except the open ones is denied until a persona is selected; persona_select locks it, a switch needs the user to name the persona",
    // A spawned child (RHEINGOLD_CHILD) follows its parent's task; the protocol is for the user's own sessions (SMF-03 3h).
    onSessionStart: (ev) => (gate.child ? undefined : protocol(gate.userName, ev.host, gate.folder)),
    onPrompt: (ev) => {
      markChild(gate, ev.session, ev.prompt);
      notePersonas(gate, ev.session, ev.prompt);
      return undefined;
    },
    onPreTool: (ev) => {
      const open = gateTool(gate, ev.session, ev.tool, ev.host);
      const id = text(ev.input.personaId);
      const signed = /handoff_write/.exec(ev.tool)?.[0] ?? gateCall(ev.tool);
      if (!open.allow) {
        // A tool that writes under its caller's name says itself what the caller lacks.
        const author = signed ? checkAuthor(gate, ev.session, ev.input, signed) : open;
        return author.allow ? open : author;
      }
      if (signed) return checkAuthor(gate, ev.session, ev.input, signed);
      if (/(?:^|__|:)session_end$/.test(ev.tool)) return checkCloser(ev.session, ev.input);
      return id && /persona_select/.test(ev.tool) ? checkSwitch(gate, ev.session, id) : open;
    },
    onAllowed: (ev) => {
      if (/session_begin/.test(ev.tool)) noteBegin(gate, ev.session, ev.input);
      if (/session_end/.test(ev.tool)) beforeSessionEnd(gate, ev.session);
    },
    onPostTool: (ev) => {
      if (/session_end/.test(ev.tool)) return undefined;
      const id = text(ev.input.personaId);
      return /persona_select/.test(ev.tool) && id ? onPersonaTool(gate, ev.session, id, responseOf(ev.payload)) : undefined;
    }
  };
}

export function sessionFlowRule(gate: GateDeps, end: EndDeps): HookRule {
  /** The file a tool writes; a notebook has a field of its own. */
  const written = (ev: ToolEvent): string | undefined => {
    const notebook = text(ev.input.notebook_path);
    return FILE_WRITES.test(ev.tool) ? ev.path ?? (notebook && end.paths.resolve(ev.cwd, notebook)) : undefined;
  };
  return {
    id: "session-flow",
    description: "session end protocol, repository tracking and the Stop gate",
    onPrompt: (ev) => {
      const state = ev.state();
      // A child never runs the end protocol, even when its task quotes the trigger phrase.
      const ending = state.persona && !state.child && isEndRequest(ev.prompt);
      if (ending) return onEndRequest(end, ev.session);
      onOtherPrompt(end, ev.session);
      return onPrompt(gate, ev.session, ev.prompt, ev.host);
    },
    // The state before the tool; what really changed is read after it (REL-04). A child's work belongs to its parent.
    onAllowed: (ev) => {
      const command = text(ev.input.command);
      if (end.session.read(ev.session).child) return;
      if (SHELL_TOOLS.has(ev.tool)) return command === undefined ? undefined : beforeShell(end, ev.session, command, end.paths.resolve(ev.cwd, folderOf(ev.input)), callOf(ev));
      const path = written(ev);
      if (path) beforeWrite(end, ev.session, path);
    },
    onPostTool: (ev) => {
      if (SHELL_TOOLS.has(ev.tool)) afterShell(end, ev.session, callOf(ev));
      const path = written(ev);
      if (path) afterWrite(end, ev.session, path, (responseOf(ev.payload) as { isError?: unknown } | undefined)?.isError !== true);
      noteReceipt(end, ev, responseOf(ev.payload));
      // agy tells no answer, so a refused close looks like a good one: judge again (REL-07a review 1).
      const closed = () => ev.host !== "agy" || certify(end.session.read(ev.session).receipts ?? [], ev.input.remaining === true).ok;
      if (/session_end/.test(ev.tool) && closed()) onSessionEnd(end, ev.session, responseOf(ev.payload));
      return undefined;
    },
    onStop: (ev) => onStop(end, ev.session)
  };
}

/** While Config fell back to neutral defaults, every prompt says so: the guards then watch the default folders, not this workspace's. `broken`: the file is there and cannot be read; then little is written (GFU-06). */
export function configWarningRule(warning: string | undefined, broken?: BrokenConfig): HookRule {
  return {
    id: "config-warning",
    description: "a missing or broken workspace config is reported on every prompt; while it is broken only the config itself and .agents are written",
    onPrompt: () =>
      warning
        ? `Config warning: ${warning}. The hook rules run on neutral defaults until it is fixed, so the profile lock, vault naming and content band do not guard this workspace's own folders.${broken ? ` Until then only ${broken.file} and .agents are written.` : ""}`
        : undefined,
    onPreTool: (ev) => (broken ? brokenToolVerdict(broken, ev) : ALLOW),
    onShell: (ev) => (broken ? brokenShellVerdict(broken, ev.command, ev.cwd) : ALLOW)
  };
}
