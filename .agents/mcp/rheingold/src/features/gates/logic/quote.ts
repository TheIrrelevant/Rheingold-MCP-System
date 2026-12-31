/*
 * ---metadata---
 * type: app-source
 * @description: Finds a quote in the text of its source (ADR 0022 decision 4). Data is quoted by whole lines, so a part of a number proves nothing; a published text verbatim between word borders. Only white space may differ.
 * @layer: business
 * @depends: kernel/find-run.ts, features/gates/logic/ux-data.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the search moved to the kernel (REL-04a)
 */
import { findRuns } from "../../../kernel/index.ts";
import type { Evidence } from "./ux-data.ts";

const flat = (text: string): string => text.normalize("NFC").replace(/\s+/g, " ").trim();
const lines = (text: string): string[] => text.split(/\r?\n/).map(flat).filter(Boolean);
const signs = (text: string): number => (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
/** Letters and digits a quote needs; a bracket or a single word is found anywhere. */
const LEAST = { data: 5, published: 20 } as const;

/** The two texts meet inside a word. A mark belongs to the sign before it: to a letter in a word, to an emoji outside one (review 2 F5). */
const joined = (before: string, after: string): boolean => /[\p{L}\p{N}]\p{M}*$/u.test(before) && /^[\p{L}\p{N}\p{M}]/u.test(after);

/** Why `quote` is not in `text`, or undefined when it is. */
export function quoteProblem(text: string, { type, quote }: Evidence): string | undefined {
  if (signs(quote) < LEAST[type]) return `the quote is too short to prove anything (at least ${LEAST[type]} letters or digits)`;
  if (type === "data") {
    const [all, wanted] = [lines(text), lines(quote)];
    const found = all.some((_line, at) => wanted.every((line, i) => all[at + i] === line));
    return found ? undefined : "the quote is no whole line of the source";
  }
  const [all, wanted] = [flat(text), flat(quote)];
  const first = all.indexOf(wanted);
  const tail = wanted.slice(-32);
  for (const at of first < 0 ? [] : findRuns(all, wanted, first)) {
    const end = at + wanted.length;
    // Enough units for one whole character, also one outside the basic plane, and the marks on it.
    if (!joined(all.slice(Math.max(0, at - 32), at), wanted) && !joined(tail, all.slice(end, end + 2))) return undefined;
  }
  return "the quote is not in the source word for word";
}
