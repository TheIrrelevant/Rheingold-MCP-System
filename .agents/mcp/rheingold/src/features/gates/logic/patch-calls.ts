/*
 * ---metadata---
 * type: app-source
 * @description: The patch a command puts into the work tree (APH-01): git apply, git am and patch taken apart into where it lands, how much of the names goes, and the patch files. No file: it comes from a pipe, a redirect or a heredoc and cannot be read.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (APH-01)
 */
/** Words as typed; `folder` is relative to where the command runs. */
export interface PatchCall { folder: string; strip: string; files: string[]; /** The one file `patch` is told to change. */ target?: string }

const VALUED = { git: /^(?:-[pC]|--(?:directory|exclude|include|whitespace))$/, patch: /^-[pdioBDFrVYz]$|^--(?:strip|directory|input|output|prefix|ifdef|fuzz|reject-file|version-control|basename-prefix|suffix)$/ };
/** Goes on with a patch that was judged when it came, or takes it back. */
const RESUMES = /^--(?:abort|quit|skip|continue|resolved|show-current-patch.*)$|^-r$/;

function parse(args: readonly string[], valued: RegExp): { flags: Map<string, string>; words: string[] } {
  const flags = new Map<string, string>();
  const words: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const [, flag, joined] = /^(-[a-zA-Z0-9]|--[a-z][a-z-]*)=?(.*)$/s.exec(args[i]) ?? [];
    if (args[i] === "--") continue;
    if (flag === undefined) words.push(args[i]);
    else flags.set(flag, joined || (valued.test(flag) ? args[(i += 1)] ?? "" : ""));
  }
  return { flags, words };
}

/** `args` behind `git apply`, `git am` or `patch`; undefined when no patch is put anywhere. */
export function patchCall(name: "apply" | "am" | "patch", args: readonly string[]): PatchCall | undefined {
  if (name === "am" && args.some((arg) => RESUMES.test(arg))) return undefined;
  const { flags, words } = parse(args, name === "patch" ? VALUED.patch : VALUED.git);
  const strip = flags.get("-p") ?? flags.get("--strip");
  if (name !== "patch") return { folder: flags.get("--directory") ?? ".", strip: strip ?? "1", files: words.includes("-") ? [] : words };
  if (["-C", "--check", "--dry-run", "-v", "--version", "--help"].some((flag) => flags.has(flag))) return undefined;
  const file = flags.get("-i") ?? flags.get("--input") ?? words[1];
  // Without -p the names are guessed from what is there.
  return { folder: flags.get("-d") ?? flags.get("--directory") ?? ".", strip: strip ?? "", files: file && file !== "-" && strip ? [file] : [], target: words[0] };
}
