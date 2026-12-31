/*
 * ---metadata---
 * type: app-source
 * @description: userText(prompt): the part of a prompt payload the user typed (B1). Drops a harness message from another session (agent hand-back) entirely, and closed harness blocks (agent-message, task-notification, system-reminder, pasted content, local command output). An unclosed tag is left as text, so it never swallows the rest.
 * @layer: shared
 * @depends: -
 * last-updated: 2026-12-21
 * last-model: claude-opus-5-6
 * last-change: a dropped block leaves a mark between words (GAT-01a review 1 F6, review 2 F9)
 */

/** Opening line of a message another session (a sub-agent hand-back) sends into this one. */
const HARNESS_MESSAGE = /^\s*Another Claude session sent a message:/;

const BLOCKS = [
  "agent-message",
  "task-notification",
  "system-reminder",
  "pasted_content",
  "pasted-content",
  "local-command-caveat",
  "local-command-stdout",
  "local-command-stderr"
];

/** A run of closed blocks, attributes allowed on the opening tag, shortest match. */
const BLOCK = new RegExp(`(?:<(${BLOCKS.join("|")})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>)+`, "g");

export function userText(prompt: string): string {
  if (HARNESS_MESSAGE.test(prompt)) return "";
  // Inside a line a block that touches a word leaves a mark, so the words around it never read as one phrase. Between two
  // spaces it leaves both; the permission phrases take exactly one space.
  return prompt.replace(BLOCK, (block: string, ...args: unknown[]) => {
    const at = args.find((a) => typeof a === "number") as number;
    const before = prompt[at - 1] ?? "\n";
    const after = prompt[at + block.length] ?? "\n";
    if (before === "\n" || after === "\n" || (/\s/.test(before) && /\s/.test(after))) return "";
    return " \u00a4 ";
  });
}
