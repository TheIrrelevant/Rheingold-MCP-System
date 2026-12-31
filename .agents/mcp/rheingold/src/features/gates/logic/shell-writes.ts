/*
 * ---metadata---
 * type: app-source
 * @description: What a shell command does to files, for the write rule (ADR 0022 decision 8, GAT-05b). It knows a closed list of forms: redirects, what a reading command writes (kernel readingCall), the writing commands below, git commands that change the work tree, a script given a path, inline code with a write call. Reading and test runs give nothing. Variables of the line and names its substitutions print are followed (kernel followed). What it cannot follow (the environment, names from a pipe) it leaves out; the diff check of the gate sees those files (GAT-06).
 * @layer: business
 * @depends: kernel/shell-words.ts, kernel/shell-command.ts, kernel/shell-reads.ts, kernel/shell-follow.ts, kernel/git-command.ts, kernel/ports.ts, features/gates/logic/patch-calls.ts, features/gates/logic/shell-flags.ts, features/gates/logic/shell-text.ts, features/gates/logic/write-rule.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: patches and copies (APH-01)
 */
import { baseName, budget, commandIndex, dryPush, followed, gitCall, inTime, judged, launch, readingCall, shellSegments, type Paths } from "../../../kernel/index.ts";
import { patchCall } from "./patch-calls.ts";
import { codeWrites, COPY, fullPath, gitWrites, inPlace, PRINTS, READS, REMOVE_ALL, rewrites, WRAP, WRITE_ALL, WRITE_REST } from "./shell-flags.ts";
import { bodyOf, groupsIn, innerText, shellText } from "./shell-text.ts";
import { changes, type Changes } from "./write-rule.ts";

const plain = (args: string[]): string[] => args.filter((arg) => arg !== "" && !/^(?:-|\d+$|\u0002)/.test(arg));

/** Stands for what find hands to its -exec command. */
const FOUND = "/\u0003found";

/** Adds one by one: a list of a hundred thousand names is too long for the arguments of one call. */
const append = (out: unknown[], more: readonly unknown[]): void => more.forEach((one) => out.push(one));
const merge = (out: Changes, more: Changes): Changes => {
  for (const key of Object.keys(more) as (keyof Changes)[]) append(out[key], more[key]);
  return out;
};

/** The changes of `command`, run in `cwd`, with its variables and printed names followed. A line that is too much to follow may change everything. */
export function shellChanges(paths: Paths, command: string, cwd: string): Changes {
  const spend = budget();
  const made = inTime(() => followedChanges(paths, command, cwd, { depth: 0, seen: new Set(), spend })) ?? changes({ remove: [paths.root] });
  // The line is read as typed too: a patch behind a variable counts where its value is in place.
  const read = new Set(made.patches.filter(({ files }) => files.length).map(({ nth }) => nth));
  return { ...made, patches: made.patches.filter(({ files, nth }) => files.length || !read.has(nth)) };
}

/** How deep in shells and substitutions a text stands, what was read of the line already, and its one budget. */
type Reading = { depth: number; seen: Set<string>; spend: (signs: number) => void };

const followedChanges = (paths: Paths, command: string, cwd: string, reading: Reading): Changes =>
  followed(command, reading.spend).map((text) => changesOf(paths, text, cwd, reading)).reduce(merge, changes({}));

function changesOf(paths: Paths, command: string, cwd: string, { depth, seen, spend }: Reading): Changes {
  const out = changes({});
  const shell = shellText(command, spend);
  let folder: string | undefined = cwd;
  let before: string | undefined;
  const full = (words: string[], at = folder) => words.flatMap((word) => fullPath(paths, at, word) ?? []);
  const add = (to: "write" | "below" | "remove" | "given" | "other", words: string[], at = folder) => append(out[to], full(words, at));
  /** `code`: a shell is given it, with variables of its own; the values of the line are in a substitution already. */
  const nested = (given: string, code = true) => {
    const text = innerText(given);
    if (text === "" || depth > 3 || folder === undefined) return;
    const key = `${folder}\n${depth}\n${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    merge(out, (code ? followedChanges : changesOf)(paths, text, folder, { depth: depth + 1, seen, spend }));
  };
  for (const segment of shellSegments(shell.text, spend)) {
    for (const n of [...segment.words, ...segment.redirects].flatMap(groupsIn)) nested(shell.groups[n], false);
    const { words, redirects } = judged(segment);
    const into = full(redirects.filter((to) => !to.startsWith("/dev/")));
    append(out.write, into);
    let at = commandIndex(words);
    while (at >= 0 && at < words.length && WRAP.has(words[at])) at += 1 + Math.max(0, commandIndex(words.slice(at + 1)));
    if (into.length && PRINTS.has(baseName(words[at] ?? ""))) out.copies.push({ from: full(plain(words.slice(at + 1))), to: into });
    if (at >= 0 && at < words.length) run(baseName(words[at]), words.slice(at + 1));
  }
  return out;

  function run(name: string, args: string[]): void {
    const named = plain(args);
    // A way that only grows is read anew for every command.
    spend(folder?.length ?? 0);
    const made = readingCall(name, args);
    add("write", made.files);
    // A program can write what it names and where it runs; what find runs and deletes is followed below.
    if (made.any.includes("program")) add("write", [...made.named, "."]);
    if (name === "cd" || name === "pushd") [folder, before] = [args.includes("-") ? before : fullPath(paths, folder, named[0] ?? "~"), folder];
    else if (WRITE_ALL.has(name)) add("write", named);
    else if (WRITE_REST.has(name)) add("write", args.filter((arg) => !arg.startsWith("-")).slice(1));
    else if (REMOVE_ALL.has(name)) add("remove", named);
    else if (COPY.has(name)) copy(name, args, named);
    else if (name === "dd") add("write", args.filter((arg) => arg.startsWith("of=")).map((arg) => arg.slice(3)));
    else if (name === "sed") add("write", inPlace(name, args));
    else if (name === "find") find(args, made.any.includes("delete"));
    else if (name === "git") git(args);
    else if (name === "patch") patched("patch", args, folder);
    else if (name === "perl" && inPlace(name, args).length) add("write", inPlace(name, args));
    else if (launched(name, args) || READS.has(name)) return;
    else {
      if (rewrites(name, args)) handed(args);
      add("other", args.map((arg) => arg.replace(/^-{0,2}[\w-]+=/, "")).filter((arg) => bodyOf(shell, arg) === undefined));
    }
  }

  function copy(name: string, args: string[], named: string[]): void {
    const into = args.findIndex((arg) => arg === "-t" || arg.startsWith("--target-directory"));
    const to = into < 0 ? named.at(-1) : args[into].includes("=") ? args[into].split("=")[1] : args[into + 1];
    const from = into < 0 ? named.slice(0, -1) : named.filter((word) => word !== to);
    if (to === undefined || from.length === 0) return;
    const child = (word: string) => `${to.replace(/\/+$/, "")}/${baseName(word)}`;
    // Into a folder: the file it becomes there.
    add("write", [to, ...from.map(child)]);
    // A link reads its source from the folder it lies in.
    out.copies.push({ from: [...full(from), ...(name === "ln" ? full([to, `${to}/..`]).flatMap((at) => full(from, at)) : [])], to: full([to, ...from.map(child)]) });
    const trees = name === "mv" || name === "rsync" || name === "ditto" || args.some((arg) => /^-[a-zA-Z]*[rRa]|^--(?:recursive|archive)$/.test(arg));
    for (const word of trees ? from : []) {
      // Only what is in the folder: "a/.", "a/*", for cp and rsync here also "a/"; ditto always.
      const inner = name === "ditto" || (name === "mv" ? /\/\*$/ : /\/(?:\.|\*)?$/).test(word);
      const [source, end, below] = full([word.replace(/\/(?:\.|\*)?$/, "") || "/", to, child(word)]);
      if (!source || !end || !below) continue;
      out.trees.push({ from: source, to: end, below: inner ? end : below });
      // What the source does not have goes from the target.
      if (name === "rsync" && args.some((arg) => arg.startsWith("--del"))) out.remove.push(inner ? end : below);
      if (name === "rsync" && args.includes("--remove-source-files")) out.remove.push(source);
    }
    if (name !== "mv") return;
    add("remove", from);
    const [end] = full([to]);
    if (end) out.moves.push({ from: full(from), to: end });
  }

  function find(args: string[], deletes: boolean): void {
    const first = args.findIndex((arg) => /^[-(!]/.test(arg));
    const roots = args.slice(0, first < 0 ? args.length : first);
    const below = (kind: "write" | "other") => (add(kind, roots.length ? roots : ["."]), kind === "write" && add("remove", roots.length ? roots : ["."]));
    if (deletes) below("write");
    args.forEach((arg, i) => {
      if (!/^-(?:exec|ok)/.test(arg)) return;
      const end = args.findIndex((word, j) => j > i && (word === ";" || word === "+"));
      const [name = "", ...rest] = args.slice(i + 1, end < 0 ? args.length : end).map((word) => word.replaceAll("{}", FOUND));
      const start = { write: out.write.length, remove: out.remove.length, given: out.given.length, other: out.other.length };
      run(baseName(name), rest);
      const took = (kind: keyof typeof start) => out[kind].splice(start[kind]).filter((path) => !path.startsWith(FOUND) || (hit.add(kind), false));
      const hit = new Set<string>();
      for (const kind of ["write", "remove", "given", "other"] as const) append(out[kind], took(kind));
      if (hit.has("other")) below("other");
      if (["write", "remove", "given"].some((kind) => hit.has(kind))) below("write");
    });
  }

  function git(args: string[]): void {
    const { name, rest, at } = gitCall(args);
    const where = at.folders.reduce<string | undefined>((dir, word) => fullPath(paths, dir, word), folder);
    const repo = at.gitDir === undefined ? where : fullPath(paths, where, at.gitDir);
    if (name === "push" && repo && !dryPush(rest)) out.pushes.push(repo);
    if (!gitWrites(name, rest)) return;
    const tree = at.workTree === undefined ? where : fullPath(paths, where, at.workTree);
    add("write", ["."], tree);
    if (name === "apply" || name === "am") patched(name, rest, tree);
    // Only clean -x takes ignored files, and the records are ignored.
    if (name === "clean" && rest.some((arg) => /^-[a-z]*x/i.test(arg))) add("remove", ["."], tree);
    // A branch reads as a file that is not there; the folder above counts already.
    const named = rest.filter((arg) => !arg.startsWith("-"));
    // These write the files below a folder they are given; reset touches the index only, clean what git does not know.
    if (name === "checkout" || name === "restore" || name === "rm") add("below", named, tree);
    if (name === "rm") add("remove", named, tree);
    const to = named.at(-1);
    if (name !== "mv" || to === undefined) return;
    add("remove", named.slice(0, -1), tree);
    add("write", [to, ...named.slice(0, -1).map((word) => `${to.replace(/\/+$/, "")}/${baseName(word)}`)], tree);
  }

  /** A patch: the files it names are read later; an operand of `patch` is the file it changes. */
  function patched(name: "apply" | "am" | "patch", args: string[], at: string | undefined): void {
    const call = patchCall(name, args.filter((arg) => bodyOf(shell, arg) === undefined));
    const [into] = call ? full([call.folder], at) : [];
    if (!call || into === undefined) return;
    if (name === "patch") add("write", [".", ...(call.target ? [call.target] : [])], into);
    const files = full(call.files, name === "patch" ? into : at);
    const made = files.some((file) => out.write.includes(file));
    out.patches.push({ nth: out.patches.length, folder: into, strip: call.strip, made, files: made || files.length < call.files.length ? [] : files });
  }

  /** A shell or interpreter: its code is read, what it is given counts. False for any other command. */
  function launched(name: string, all: string[]): boolean {
    const start = launch(name, all.filter((arg) => bodyOf(shell, arg) === undefined));
    if (!start) return false;
    const code = start.code !== undefined ? [start.code] : start.input ? all.flatMap((arg) => bodyOf(shell, arg) ?? []) : [];
    if (start.shell) {
      for (const text of code) nested(text);
      if (start.code === undefined) handed(start.given);
      return true;
    }
    const writes = code.flatMap((text) => codeWrites(innerText(text), name) ?? []);
    add("write", writes);
    if (!code.length || code.some((text) => codeWrites(innerText(text), name))) handed(start.given);
    return true;
  }

  /** What a script is given may be written; a bare word only when it names something that is there. */
  function handed(args: string[]): void {
    const words = args.map((arg) => arg.replace(/^-{0,2}[\w-]+=/, "")).filter((arg) => arg !== "" && !arg.startsWith("-"));
    const isPath = (word: string) => /[^.]/.test(word) && /[/.]/.test(word);
    add("write", words.filter(isPath));
    add("given", words.filter((word) => !isPath(word)));
  }
}
