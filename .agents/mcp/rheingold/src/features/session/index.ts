/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the session feature: state store, start gate, end protocol, session_begin / persona_select / session_end, persona check, note times and child marker. Re-exports only.
 * @layer: surface
 * @depends: features/session/store.ts, logic/ports.ts, logic/gate.ts, logic/end.ts, logic/begin.ts, logic/close.ts, logic/broken-config.ts, io.ts, external.ts, tools.ts, rules.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */
export { createSessionStore, type SessionStore } from "./store.ts";
export type { BrokenConfig, ChildMarker, EndDeps, GateDeps } from "./logic/ports.ts";
export { gateTool, isOpenTool, markChild, onPersonaSelected, onPrompt, protocol, switchPersona } from "./logic/gate.ts";
export { beforeSessionEnd, MAX_STOP_BLOCKS, onEndRequest, onOtherPrompt, onSessionEnd, onStop } from "./logic/attempt.ts";
export { endProtocol, isEndRequest, isWorkspaceTool, repoProblems, trackWrite } from "./logic/end.ts";
export { beginSession, createRunState, selectPersona, type BeginSources, type Run, type RunState } from "./logic/begin.ts";
export { onPersonaTool, checkSwitch, notePersonas, selectionFailed } from "./logic/select.ts";
export { checkAuthor, noteBegin, sessionStamp, type Stamp } from "./logic/identity.ts";
export { localDay, sessionEnd, type GateResult, type NoteTimes } from "./logic/close.ts";
export { certify, checkCloser, noteReceipt } from "./logic/receipts.ts";
export { createNoteTimes, createPersonaExists, createPersonasNamed } from "./io.ts";
export { registerSessionTools, type SessionToolDeps } from "./tools.ts";
export { createChildMarker } from "./external.ts";
export { configWarningRule, sessionFlowRule, sessionGateRule } from "./rules.ts";
