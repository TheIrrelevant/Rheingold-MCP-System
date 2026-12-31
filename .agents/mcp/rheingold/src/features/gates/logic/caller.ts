/*
 * ---metadata---
 * type: app-source
 * @description: Proof that a gate call comes from the session it names (GAT-05a): the hook writes a print of the call into the record of the session that makes it, the server takes that print away before it acts and looks for it only under the session the call names. So a call that names another session, or one no hook has seen, writes nothing, also when a hook rule is broken or missing.
 * @layer: business
 * @depends: kernel/session-view.ts, kernel/ports.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: commits and screens of gate_submit_ux (GRL-03)
 */
import type { Hash, SessionPort } from "../../../kernel/index.ts";

export interface GateCall {
  /** Bare name, such as gate_open. */
  tool: string;
  input: Readonly<Record<string, unknown>>;
}

type Fields = true | readonly [Fields] | { readonly [key: string]: Fields };
const OUTPUT = { command: true, output: true } as const;
const CALLER = { task: true, revision: true, session: true } as const;
/** The input of every tool, field by field as its schema in tools.ts takes it (a test compares them); a list of one stands for a list. */
export const FIELDS: Readonly<Record<string, { readonly [key: string]: Fields }>> = {
  gate_open: { task: true, session: true, plan: true, repos: true, ui: true },
  gate_request_transition: { ...CALLER, to: true },
  gate_submit_ux: { ...CALLER, claims: [{ id: true, claim: true, confidence: true, evidence: { type: true, source: true, quote: true } }], decisions: [{ id: true, decision: true, claims: true }], commits: true, screens: [{ decision: true, met: true, seen: true, file: true }] },
  gate_submit_review: { ...CALLER, verdict: true, commits: true, findings: [{ location: true, impact: true, evidence: true, failure: OUTPUT }], rulings: [{ id: true, state: true, evidence: true }] },
  gate_submit_fix: { ...CALLER, fixes: [{ id: true, commit: true, rejection: OUTPUT }] }
};
/** What the schema puts in when the caller leaves it out. */
const DEFAULTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = { gate_submit_review: { findings: [], rulings: [] } };

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `value` with only the known fields, keys in one order; what does not fit stays as it is, the schema refuses it. */
function known(value: unknown, fields: Fields): unknown {
  if (fields !== true && Array.isArray(fields)) return Array.isArray(value) ? value.map((item) => known(item, fields[0])) : value;
  if (!isMap(value)) return value;
  const inner = (key: string): Fields => (fields === true ? true : (fields as Record<string, Fields>)[key]);
  return Object.keys(fields === true ? value : fields).sort().filter((key) => value[key] !== undefined).map((key) => [key, known(value[key], inner(key))]);
}

/** The whole call as both sides see it: the hook gets the input as sent, the server parsed, with defaults and without unknown keys. */
export const callPrint = (hash: Hash, { tool, input }: GateCall): string =>
  hash.sha1(JSON.stringify([tool, known({ ...DEFAULTS[tool], ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) }, FIELDS[tool] ?? {})]));

/** More calls than this do not wait at once; older ones were denied by the user or never ran. */
const MOST = 16;

/** Hook side: this session makes this call now. A list, not a set: the same call can run twice at once. */
export function noteCall(port: SessionPort, hash: Hash, session: string, call: GateCall): void {
  port.patch(session, "gates", "gateCalls", (now) => [...(now ?? []), callPrint(hash, call)].slice(-MOST));
}

/** Hook side, on a new prompt: calls of an earlier one that were never taken prove nothing any more. */
export function dropCalls(port: SessionPort, session: string): void {
  if (port.read(session).gateCalls?.length) port.patch(session, "gates", "gateCalls", undefined);
}

/** Server side: takes the print of this call out of the one host record that has it; each proves a single call, and only for the author that same record names. */
function takeCall(ports: readonly SessionPort[], hash: Hash, session: string, call: GateCall, author: Pick<Caller, "persona" | "model">): { port: SessionPort } | { problem: string } {
  const print = callPrint(hash, call);
  const having = ports.filter((port) => port.read(session).gateCalls?.includes(print));
  if (having.length > 1) return { problem: "Nothing was written: two hosts hold this call for the same session id, so its session is not certain." };
  const [port] = having;
  const own = port?.read(session);
  if (own && (own.persona !== author.persona || own.begun?.model !== author.model)) return { problem: `Nothing was written: the host that made this call does not hold ${author.persona} on ${author.model} for session ${JSON.stringify(session)}.` };
  let taken = false;
  port?.patch(session, "gates", "gateCalls", (now = []) => {
    const at = now.indexOf(print);
    taken = at >= 0;
    return now.filter((_, i) => i !== at);
  });
  return port && taken ? { port } : { problem: `Nothing was written: no hook has seen session ${JSON.stringify(session)} make this call.` };
}

/** Who calls, by the hooks' record; `port` = the record that proved it, where the task is bound. */
export interface Caller {
  persona?: string;
  model?: string;
  problem?: string;
  /** What leads on, when it is not a new persona_select. */
  recover?: string;
  port?: SessionPort;
}

const RECOVER = "Repeat the call once with this session's own id. If it is refused again, the hooks of this host do not run or the gates rule is broken: stop the task and tell the user.";

/** The caller of the gate tools: a certain author (`stamp`) whose session was seen making this very call. */
export function provenCaller(ports: readonly SessionPort[], hash: Hash, stamp: (session: string) => Pick<Caller, "persona" | "model" | "problem">): (session: string, call: GateCall) => Caller {
  return (session, call) => {
    const author = stamp(session);
    if (author.problem || !author.persona) return author;
    try {
      const taken = takeCall(ports, hash, session, call, author);
      return "problem" in taken ? { problem: taken.problem, recover: RECOVER } : { ...author, port: taken.port };
    } catch (error) {
      return { problem: `Nothing was written: the record of this session could not be changed (${error instanceof Error ? error.message : String(error)}).`, recover: RECOVER };
    }
  };
}
