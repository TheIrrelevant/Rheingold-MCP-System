/*
 * ---metadata---
 * type: app-source
 * @description: Subagent protocol prompts: the persona marker, the child start prompt, and the resume prompt.
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the marker of a run that counts for a task (GAT-07b)
 */

/** The session-start gate reads this marker and locks the persona the parent chose. */
export function personaMarker(persona: string): string {
  return `[rheingold persona=${persona}]`;
}

export function parsePersonaMarker(text: string): string | undefined {
  return text.match(/\[rheingold persona=([a-z0-9-]+)\]/)?.[1];
}

/** What the gates need of a run that counts for a task: the task, and the model as its author's (GAT-07b). */
export interface RunMarker {
  task: string;
  model: string;
}

export const runMarker = ({ task, model }: RunMarker): string => `[rheingold task=${task} model=${model}]`;

/** Read only in the line after the first persona marker, where the spawner puts it; anywhere else it is text of the task. */
export function parseRunMarker(text: string): RunMarker | undefined {
  const [, task, model] = text.match(/\[rheingold persona=[a-z0-9-]+\](?:\r?\n\[rheingold task=([A-Z0-9-]+) model=([^\s\]]+)\](?=\r?\n|$))?/) ?? [];
  return task && model ? { task, model } : undefined;
}

const runLine = (task?: string, model?: string): string[] => (task && model ? [runMarker({ task, model })] : []);

/** Providers whose children do not get MEMORY.md and USER-PREFERENCES.md in the system prompt and read them first (codex; google = agy, SWP-04 AC5). */
const RULE_FILE_READERS = ["codex", "google"];
export const readsRuleFiles = (provider?: string): boolean => RULE_FILE_READERS.includes(provider ?? "");

/** First-message preamble of a child that reads the rule files itself (agy; Codex has the same text in its args). */
export const RULES_PREAMBLE = "Before the task, read MEMORY.md and USER-PREFERENCES.md in the workspace root and follow them. The session gate is already open for you: never call session_begin or persona_select.\n\n";

export interface ChildPromptInput {
  persona: string;
  task: string;
  parentSession?: string;
  /** "marker" skips the MCP start calls; the hooks lock the persona from the marker. Default "mcp". */
  startup?: "mcp" | "marker";
  provider?: string;
  model?: string;
  /** Task of the gate engine the child is started for. */
  taskId?: string;
}

function startLines(input: ChildPromptInput): string[] {
  if (input.startup === "marker") {
    return [
      `You run on provider ${input.provider ?? "unknown"}, model ${input.model ?? "unknown"}. Use these exact names whenever you are asked for them.`,
      "Start protocol, before the task:",
      "1. The session protocol is already done: the marker above locked your persona. Do not call session_begin or persona_select.",
      `2. Read .agents/personas/${input.persona}/identity.md and act as that persona.`,
      "3. Your skill list holds only this persona's skills. Before the task, check which ones fit it and read their SKILL.md; then work.",
      readsRuleFiles(input.provider)
        ? "4. Read MEMORY.md and USER-PREFERENCES.md in the workspace root. The parent completed startup. Skip interactive session steps."
        : "4. MEMORY.md and USER-PREFERENCES.md are in your system prompt; follow them.",
      "5. The workspace hooks apply to you: a blocked tool call names the rule; fix the cause, never work around it."
    ];
  }
  return [
    "Start protocol, before the task:",
    "1. Call the rheingold MCP tool session_begin with your provider and model.",
    `2. Call persona_select with "${input.persona}". Do not ask the user for a persona; the parent already chose it.`,
    "3. Follow MEMORY.md and the persona identity from those payloads. The workspace hooks apply to you too."
  ];
}

export function childPrompt(input: ChildPromptInput): string {
  return [
    personaMarker(input.persona),
    ...runLine(input.taskId, input.model),
    `You are a rheingold subagent. The parent agent${input.parentSession ? ` (session ${input.parentSession})` : ""} chose your persona: ${input.persona}.`,
    ...startLines(input),
    "Rules:",
    "Write your report in Turkish, including headings. Keep technical identifiers unchanged.",
    "- Do not spawn other agents.",
    "- Do not commit, push, write handoff notes, or run the session end protocol. The parent does that.",
    "- Stay inside the task. If something blocks you, stop and report it instead of working around it.",
    "When you finish, report: a short summary, every file you changed, the tests or checks you ran with their result, and anything left open.",
    "",
    "TASK:",
    input.task.trim()
  ].join("\n");
}

/** Who the child is, for a follow-up whose session state may be lost (REL-02 AC3). `task` is the logged start of its first task. */
export interface ResumeIdentity {
  persona?: string;
  task?: string;
  /** Task of the gate engine and the model of this run. */
  taskId?: string;
  model?: string;
}

/** With a persona the marker comes first, so the session gate locks a child again whose temp state is gone. */
export function resumePrompt(message: string, who: ResumeIdentity = {}): string {
  const identity = who.persona
    ? [personaMarker(who.persona), ...runLine(who.taskId, who.model), `You are still the rheingold subagent with the persona ${who.persona}. Do not call session_begin or persona_select and do not ask for a persona.`]
    : [];
  const task = who.persona && who.task ? [`Your first task began: ${who.task}`] : [];
  return [
    ...identity,
    ...task,
    "Follow-up from the parent agent. Keep your persona, protocol, and rules from the first message.",
    "Write your follow-up report in Turkish, including headings. Keep technical identifiers unchanged.",
    "Report again at the end: summary, changed files, checks with results, open items.",
    "",
    message.trim()
  ].join("\n");
}
