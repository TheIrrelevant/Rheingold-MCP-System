/*
 * ---metadata---
 * type: app-source
 * @description: The files a Codex apply_patch text leaves behind (REL-04 AC1): parses the patch and applies it to the current texts as codex-rs/apply-patch 0.179.0 does (same line search, same line endings), so a hook judges the real result. Throws where Codex refuses the patch.
 * @layer: shared
 * @depends: kernel/find-run.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: links, one limit for the whole patch (REL-04a review 2)
 */
import { findRuns } from "./find-run.ts";

/** One block of an update: `old` lines become `next`; `kept` pairs the context lines that stand in both. */
interface Chunk {
  context?: string;
  old: string[];
  next: string[];
  kept: Array<[number, number]>;
  /** The old lines stand at the end of the file. */
  end?: boolean;
}
export type PatchFile = { path: string } & ({ kind: "add"; text: string } | { kind: "delete" } | { kind: "update"; moveTo?: string; chunks: Chunk[] });
type Update = Extract<PatchFile, { kind: "update" }>;

const fail = (reason: string): never => {
  throw new Error(reason);
};

function updateLine(file: Update, line: string, bare: string): void {
  const { chunks } = file;
  const last = chunks.at(-1);
  const header = bare === "@@" || bare.startsWith("@@ ");
  if (last?.end && !header) return bare ? fail(`an @@ line has to follow "*** End of File" in ${file.path}`) : undefined;
  const move = !last && !file.moveTo ? /^\*\*\* Move to: ([^]*)$/.exec(bare) : null;
  if (move) {
    file.moveTo = move[1];
    return;
  }
  if (header) return void chunks.push({ context: bare === "@@" ? undefined : bare.slice(3), old: [], next: [], kept: [] });
  if (bare === "*** End of File") {
    if (last) last.end = true;
    return;
  }
  const sign = line === "" ? " " : line[0];
  if (!" +-".includes(sign)) fail(`a line of ${file.path} starts with none of space, + and -: ${line.slice(0, 80)}`);
  const chunk = last ?? { old: [], next: [], kept: [] };
  if (!last) chunks.push(chunk);
  if (sign === " ") chunk.kept.push([chunk.old.length, chunk.next.length]);
  if (sign !== "+") chunk.old.push(line.slice(1));
  if (sign !== "-") chunk.next.push(line.slice(1));
}

/** The file sections of a patch, in order. */
export function parsePatch(text: string): PatchFile[] {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const files: PatchFile[] = [];
  const begin = lines.findIndex((line) => line.trim() === "*** Begin Patch");
  for (const line of begin < 0 ? [] : lines.slice(begin + 1)) {
    const now = files.at(-1);
    // A header after a space is a context line of an update.
    const bare = now?.kind === "update" ? line.trimEnd() : line.trim();
    const head = /^\*\*\* (?:(Add|Update|Delete) File: ([^]*)|End Patch)$/.exec(bare);
    if (head) {
      if (now?.kind === "update" && !now.chunks.length) fail(`the update of ${now.path} is empty`);
      if (!head[1]) return files.length ? files : fail("the patch names no file");
      files.push(head[1] === "Add" ? { kind: "add", path: head[2], text: "" } : head[1] === "Delete" ? { kind: "delete", path: head[2] } : { kind: "update", path: head[2], chunks: [] });
    } else if (now?.kind === "update") updateLine(now, line, bare);
    else if (now?.kind === "add" && line.startsWith("+")) now.text += `${line.slice(1)}\n`;
    else if (now || !bare.startsWith("*** Environment ID:")) fail(`a line belongs to no file: ${line.slice(0, 80)}`);
  }
  return fail("the patch has no Begin Patch and End Patch line");
}

const plain = (line: string): string =>
  line.trim().replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201f]/g, '"').replace(/[\u00a0\u2002-\u200a\u202f\u205f\u3000]/g, " ");
/** How closely lines have to agree, strictest first. */
const READINGS: ReadonlyArray<(line: string) => string> = [(line) => line, (line) => line.trimEnd(), (line) => line.trim(), plain];

/** What a whole patch may cost, in compared lines; more takes seconds, and no patch written for a file comes near. */
const MOST_STEPS = 100_000_000;
/** Taking a file apart and putting it together costs as much per line as this many comparisons. */
const PER_LINE = 20;
type Spend = (steps: number) => void;

/** Search in the lines of one file: where `wanted` stands from `start` on, -1 = nowhere. Each reading of the lines is made once. */
function seeker(lines: readonly string[], spend: Spend): (wanted: readonly string[], start: number, end?: boolean) => number {
  const read: string[][] = [];
  return (wanted, start, end = false) => {
    if (!wanted.length) return start;
    const last = lines.length - wanted.length;
    const from = end ? Math.max(last, start) : start;
    if (from > last) return -1;
    for (const [i, reading] of READINGS.entries()) {
      for (const at of findRuns((read[i] ??= lines.map(reading)), wanted.map(reading), from)) {
        spend(at - from + wanted.length);
        return at;
      }
      spend(lines.length - from + wanted.length);
    }
    return -1;
  };
}

/** Text of a file after the chunks of its update. */
function updated(path: string, text: string, chunks: readonly Chunk[], spend: Spend): string {
  const source = [...text.matchAll(/([^\r\n]*)(\r\n|\r|\n)|[^\r\n]+$/g)].map((m) => ({ text: m[2] ? m[1] : m[0], end: m[2] }));
  const lines = source.map((line) => line.text);
  spend(lines.length * PER_LINE);
  const seek = seeker(lines, spend);
  const edits: Array<{ at: number; drop: number; put: string[] }> = [];
  let from = 0;
  for (const { context, old, next, kept, end } of chunks) {
    if (context !== undefined) {
      const at = seek([context], from);
      from = at < 0 ? fail(`${path} has no line "${context.slice(0, 80)}"`) : at + 1;
    }
    if (!old.length) {
      edits.push({ at: lines.length, drop: 0, put: next });
      continue;
    }
    let [wanted, put] = [old, next];
    let at = seek(wanted, from, end);
    if (at < 0 && wanted.at(-1) === "") {
      // The empty last line of a chunk can stand for the line end of the file.
      wanted = wanted.slice(0, -1);
      if (put.at(-1) === "") put = put.slice(0, -1);
      at = seek(wanted, from, end);
    }
    if (at < 0) fail(`the lines to replace are not in ${path}: ${old[0].slice(0, 80)}`);
    let [a, b] = [0, 0];
    // Context lines stay as the file has them.
    for (const [i, j] of [...kept.filter(([i, j]) => i < wanted.length && j < put.length), [wanted.length, put.length]]) {
      if (a !== i || b !== j) edits.push({ at: at + a, drop: i - a, put: put.slice(b, j) });
      [a, b] = [i + 1, j + 1];
    }
    from = at + wanted.length;
  }
  const usual = source.find((line) => line.end)?.end ?? "\n";
  const out: string[] = [];
  let done = 0;
  const keep = (to: number) => source.slice(done, to).forEach((line) => out.push(line.text + (line.end ?? usual)));
  for (const { at, drop, put } of edits.sort((x, y) => x.at - y.at)) {
    keep(at);
    out.push(...put.map((line) => line + usual));
    done = at + drop;
  }
  keep(source.length);
  return out.join("");
}

/** A path as the patch writes it and as the disk has it, with the text its file has afterwards; undefined = the file is gone. */
export type PatchedFile = { path: string; real: string; text: string | undefined };
/** The file behind a path: `id` is the same for every way to write it, `link` = the path itself is a link. */
type FileAt = (path: string) => { real: string; id: string; link: boolean };

/**
 * Every path the sections name, each spelling once. `full` completes a path, `at` finds the file behind it (letter
 * case, links), `before` its text on disk; a later section sees what an earlier one left, whatever name it uses.
 */
export function patchedFiles(files: readonly PatchFile[], full: (path: string) => string, before: (path: string) => string | undefined, at: FileAt = (path) => ({ real: path, id: path, link: false })): PatchedFile[] {
  const after = new Map<string, string | undefined>();
  const named = new Map<string, ReturnType<FileAt>>();
  const id = (path: string): string => {
    if (!named.has(path)) named.set(path, at(path));
    return named.get(path)!.id;
  };
  /** The file goes. A link would go alone and its file stay, so a patch may not do it. */
  const drop = (path: string): void => {
    after.set(id(path), undefined);
    if (named.get(path)!.link) fail(`${path} is a link; remove or rename it in the shell`);
  };
  let steps = 0;
  const spend: Spend = (more) => void ((steps += more) > MOST_STEPS && fail("it is too large to check in time"));
  const now = (path: string): string => (after.has(id(path)) ? after.get(id(path)) : before(path)) ?? fail(`${path} does not exist`);
  for (const file of files) {
    const path = full(file.path);
    if (file.kind === "add") after.set(id(path), file.text);
    else if (file.kind === "delete") {
      now(path);
      drop(path);
    } else {
      const text = updated(path, now(path), file.chunks, spend);
      after.set(id(file.moveTo === undefined ? path : full(file.moveTo)), text);
      if (file.moveTo !== undefined) drop(path);
    }
  }
  return [...named].map(([path, { real, id: key }]) => ({ path, real, text: after.get(key) }));
}
