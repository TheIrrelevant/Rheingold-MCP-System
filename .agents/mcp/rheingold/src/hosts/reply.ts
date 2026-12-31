/*
 * ---metadata---
 * type: app-source
 * @description: Host reply formats: the stdout each host (Claude Code, Cursor, Antigravity; Codex uses the Claude format) expects for an Outcome, the Cursor duplicate-run filter, and the hook debug trace line (payload shape only, never tool input values; infra/trace.ts writes it). Pure.
 * @layer: backend
 * @depends: kernel/types.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */
import { noticeText, onePerSource, type Host, type Outcome, type Payload } from "../kernel/index.ts";

/**
 * Cursor also runs the project's Claude hooks (.claude/settings.json). Only the cursor host acts on a Cursor
 * payload, so every rule runs once per event.
 */
export function isDuplicateRun(host: Host, payload: Payload): boolean {
  // Cursor marks its payloads with cursor_version; Codex with turn_id (it has its own `codex` host).
  return host === "claude" && (payload.cursor_version !== undefined || (payload as Record<string, unknown>).turn_id !== undefined);
}

/** One outcome for a host event that became several payloads: the first denial, else the first outcome, with every failed source once. */
export function mergeOutcomes(outcomes: Outcome[]): Outcome {
  const found: Outcome = outcomes.find((o) => o.kind === "verdict" && !o.verdict.allow) ?? outcomes[0] ?? { kind: "context" };
  const failed = onePerSource(outcomes.flatMap((o) => o.failed ?? []));
  return failed.length > 0 ? { ...found, failed } : found;
}

const join = (...parts: unknown[]): string => parts.filter(Boolean).join("\n\n");

/**
 * Adds the notice where the host can show one without changing the decision: systemMessage on Claude and Codex, the
 * reason or an injected message on agy, the context or the denial on Cursor. Elsewhere the line hook.ts prints on stderr stays.
 */
function withNotice(host: Host, payload: Payload, outcome: Outcome, notice: string): string {
  const out = JSON.parse(decision(host, payload, outcome) || "{}") as Record<string, unknown>;
  if (host === "claude") return JSON.stringify({ ...out, systemMessage: notice });
  if (outcome.kind === "context") return decision(host, payload, { kind: "context", text: join(outcome.text, notice) });
  if (host === "agy" && out.decision) return JSON.stringify({ ...out, reason: join(out.reason, notice) });
  if (host === "cursor" && out.permission === "deny") return JSON.stringify({ ...out, user_message: join(out.user_message, notice), agent_message: join(out.agent_message, notice) });
  return JSON.stringify(out);
}

/** The stdout reply each host expects, with the notice of a degraded run. */
export function reply(host: Host, payload: Payload, outcome: Outcome): string {
  return outcome.failed?.length ? withNotice(host, payload, outcome, noticeText(outcome.failed)) : decision(host, payload, outcome);
}

/** The decision or context alone. Allow stays silent so the host keeps its own permission flow. */
function decision(host: Host, payload: Payload, outcome: Outcome): string {
  const event = payload.hook_event_name ?? "PreToolUse";
  if (host === "agy") {
    if (outcome.kind === "stop") {
      return outcome.text ? JSON.stringify({ decision: "continue", reason: outcome.text }) : "{}";
    }
    if (outcome.kind === "context") {
      // agy PostToolUse only accepts {} or overwriteResult; injectSteps applies to SessionStart and PreInvocation.
      if (event.toLowerCase() === "posttooluse" || !outcome.text) return "{}";
      return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: outcome.text } }] });
    }
    return outcome.verdict.allow ? JSON.stringify({ decision: "allow" }) : JSON.stringify({ decision: "deny", reason: outcome.verdict.reason });
  }
  if (outcome.kind === "stop") {
    if (host === "cursor") {
      return JSON.stringify(outcome.text ? { followup_message: outcome.text } : {});
    }
    return outcome.text ? JSON.stringify({ decision: "block", reason: outcome.text }) : "";
  }
  if (outcome.kind === "context") {
    if (host === "cursor") {
      if (event.toLowerCase() === "beforesubmitprompt") {
        return JSON.stringify({ continue: true });
      }
      return JSON.stringify(outcome.text ? { additional_context: outcome.text } : {});
    }
    return outcome.text ? JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: outcome.text } }) : "";
  }
  const { verdict } = outcome;
  if (verdict.allow) {
    if (host === "cursor") {
      return event.toLowerCase() === "beforeshellexecution" ? JSON.stringify({ permission: "allow" }) : "{}";
    }
    return "";
  }
  if (host === "cursor") {
    return JSON.stringify({ permission: "deny", user_message: verdict.reason, agent_message: verdict.reason });
  }
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: verdict.reason }
  });
}

/** Hook debug trace line: the shape of a payload and the start of the reply. */
export function traceLine(host: string, payload: Payload, out: string, at: Date): string {
  const input = payload.tool_input;
  return JSON.stringify({
    at: at.toISOString(),
    host,
    event: payload.hook_event_name,
    tool: payload.tool_name,
    session: payload.session_id ?? payload.conversation_id,
    keys: Object.keys(payload),
    inputKeys: input && typeof input === "object" ? Object.keys(input) : undefined,
    reply: out.slice(0, 300)
  });
}
