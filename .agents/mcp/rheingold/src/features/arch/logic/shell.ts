/*
 * ---metadata---
 * type: app-source
 * @description: The approval guard on a shell line (APH-01, ADR 0013 amendment 1): an ARCHITECTURE.md or ADR that is not approved yet does not become it by a command that says so, by a copy of an approved file, or by a patch that adds the status.
 * @layer: business
 * @depends: kernel/types.ts, kernel/ports.ts, features/arch/logic.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (APH-01)
 */
import { ALLOW, deny, type SessionPort, type Verdict } from "../../../kernel/index.ts";
import { type ArchTree, isApproved } from "../logic.ts";

/** What a shell line does to files of the workspace, as full paths. */
export interface ShellMade {
  written: string[];
  removed: string[];
  copies: ReadonlyArray<{ from: string[]; to: string[] }>;
  /** Patches put into the workspace, with the files they name and their text; `names` undefined when it cannot be read, `made` when it is not on the disk: this line writes it, or there is none. */
  patches: ReadonlyArray<{ names: string[] | undefined; text: string; made: boolean }>;
}

const DESIGN = /(?:^|[\\/])(?:adr[\\/][^\\/]+\.md|architecture\.md)$/i;
const IN_ADR = /[\\/]adr[\\/][^\\/]+$/i;
/** A line a patch brings in; with -R one it takes out. On a design that is not approved a patch that only takes it out does not fit anyway. */
const ADDS = /^[+-]\s*["']?status["']?\s*:[^\n]*approved/im;

const nameOf = (path: string): string => path.split(/[\\/]/).at(-1)!.toLowerCase();
/** Names of the files whose own part of the patch has the status line. */
const claimed = (text: string): string[] =>
  text.split(/^(?=diff --git |--- [^\n]*\n\+\+\+ )/m).filter((part) => ADDS.test(part)).flatMap((part) => [...part.matchAll(/^(?:---|\+\+\+) "?([^\t\r\n"]+)/gm)].map(([, path]) => nameOf(path.trim())));

export function checkShell(session: SessionPort, tree: Pick<ArchTree, "read">, userName: string, id: string, command: string, made: ShellMade): Verdict {
  if (session.read(id).archApproved === true) return ALLOW;
  const approved = (path: string) => isApproved(tree.read(path) ?? "");
  const open = (path: string) => DESIGN.test(path) && !approved(path);
  const ask = `status: approved needs ${userName}'s approval in this turn: ${userName} writes "approve architecture" at the start of their own message (RULE.md 9.2, ADR 0013).`;
  const says = /approved/i.test(command);
  if (made.patches.some(({ names, made: here }) => names === undefined && (says || !here))) return deny(`Architecture: this patch cannot be read here, and a patch can approve a design. Nothing was changed. Give it as a file that is there: "git apply <file>" or "patch -p1 -i <file>".`);
  // A renamed ADR keeps its own status.
  const brings = ({ from, to }: ShellMade["copies"][number]) => from.filter(approved).flatMap((file) => to.filter((path) => open(path) && !(made.removed.includes(file) && IN_ADR.test(file) && IN_ADR.test(path))));
  const hit = (says ? made.written.find(open) : undefined) ?? made.copies.flatMap(brings)[0] ?? made.patches.flatMap(({ names, text }) => (names ?? []).filter((file) => claimed(text).includes(nameOf(file)))).find(open);
  return hit === undefined ? ALLOW : deny(`Architecture: ${hit} is not approved, and this command writes it with the word "approved" or from an approved file. Nothing was changed. ${ask} For any other change use Edit or Write, which see the whole text.`);
}
