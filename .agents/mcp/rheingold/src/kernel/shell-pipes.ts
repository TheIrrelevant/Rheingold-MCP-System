/*
 * ---metadata---
 * type: app-source
 * @description: One simple command of a shell line as the tokenizer gives it, and which commands it reads from: by a pipe, a group before a pipe, or as <(...) (GFU-10). Pure.
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GFU-10); Segment moved here from kernel/shell-words.ts
 */

/** One simple command: its words (quotes removed) and the files its output redirects write to. */
export interface Segment {
  words: string[];
  redirects: string[];
}

/** What kernel/shell-handed.ts asks of a command beside its words. */
export interface Note {
  /** Where it begins in the text; undefined when it was read from a text of its own. */
  at?: number;
  /** Its heredocs and here-strings, as typed. */
  bodies: string[];
  /** The commands whose output it reads. */
  from: Segment[];
}
export type Notes = Map<Segment, Note>;

/** Words that may stand before a command. */
export const BEFORE_COMMAND = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{", "time"]);
/** Words that begin a group of commands with one input, and words that end one. */
const OPENS = new Set(["{", "if", "while", "until", "for", "select", "case"]);
const CLOSES = new Set(["}", "fi", "done", "esac"]);

/** Told of the commands and signs of one level as they are read, it notes for every command what it reads. Without `notes` it only counts the groups. */
export function pipes(result: Segment[], notes: Notes | undefined, spend: (signs: number) => void) {
  /** What the next command reads, and what every command of a group reads. */
  let from: readonly Segment[] | undefined;
  let input: readonly Segment[] | undefined;
  /** Where the part before a pipe begins. */
  let part = 0;
  const groups: Array<{ part: number; input?: readonly Segment[] }> = [];
  const note = (seg: Segment): Note | undefined => {
    if (notes && !notes.has(seg)) notes.set(seg, { bodies: [], from: [] });
    return notes?.get(seg);
  };
  const feed = (seg: Segment, more: readonly Segment[]) => {
    if (notes) spend(more.length);
    more.forEach((one) => note(seg)?.from.push(one));
  };
  return {
    feed,
    body: (seg: Segment, text: string) => void note(seg)?.bodies.push(text),
    push: (seg: Segment, at: number) => {
      const own = note(seg);
      if (own) own.at = at;
      if (from && OPENS.has(seg.words[0])) input = from;
      const read = from ?? input;
      if (read) feed(seg, read);
      from = undefined;
      const closes = CLOSES.has(seg.words[0]);
      // Which command opened the group is not looked up: all before it count.
      part = closes ? 0 : result.length;
      if (closes) input = undefined;
      result.push(seg);
    },
    pipe: () => {
      if (!notes) return;
      spend(result.length - part);
      from = result.slice(part);
    },
    open: () => {
      groups.push({ part: result.length, input });
      [input, from] = [from ?? input, undefined];
    },
    /** False when no group is open. */
    close: (): boolean => {
      const group = groups.pop();
      if (group) ({ part, input } = group);
      return group !== undefined;
    }
  };
}
