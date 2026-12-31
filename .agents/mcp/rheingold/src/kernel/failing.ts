/*
 * ---metadata---
 * type: app-source
 * @description: The lines of a long command output that say what failed and where (file:line, error, expected, actual), then its end. An agent reads this instead of the whole output. Pure.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (BUG-01, third part)
 */
const PLACE = /[\w@./-]+\.[a-z]{1,5}[:(]\d+/i;
const FAULT = /\bnot ok\b|\bFAIL(?:ED)?\b|\b[A-Za-z]*[Ee]rror\b|\b(?:expected|actual)\b|[✖✗×]/;
/** What passed, and the frames of the runner itself. */
const FINE = /^\s*(?:ok \d|[✔✓]|# Subtest)|node:internal|node_modules/;
const FRAME = /^\s*at /;
/** Lines of a message that goes on below its key (`error: |-`). */
const BELOW = 3;
/** The end of an output holds its totals. */
const END = 300;

/** `text` whole up to `max` characters. */
export function failing(text: string, max: number): string {
  if (text.length <= max) return text;
  const picked = new Set<string>();
  let below = 0;
  let framed = false;
  for (const line of text.split("\n")) {
    const frame = FRAME.test(line);
    // Of a stack only the first frame, the place itself.
    const says: boolean = !FINE.test(line) && (frame ? !framed && PLACE.test(line) : FAULT.test(line) || PLACE.test(line));
    if (says || (below > 0 && line.trim())) picked.add(line.trim().slice(0, END));
    below = says && /\|-?\s*$/.test(line) ? BELOW : below - 1;
    framed = frame && (framed || says);
  }
  let body = "";
  for (const line of picked) {
    if (body.length + line.length + END + 10 > max) break;
    body += `${line}\n`;
  }
  return body ? `${body}...\n${text.slice(-END)}` : `...${text.slice(3 - max)}`;
}
