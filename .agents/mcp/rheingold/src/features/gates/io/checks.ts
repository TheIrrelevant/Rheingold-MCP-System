/*
 * ---metadata---
 * type: app-source
 * @description: RunCheck over the configured command of a repo (ADR 0022 D2, AC1 and AC2 of GAT-06). A check takes minutes and a call does not wait for it: the first call starts it and says so, the same call later gets the result. One file per repo in .agents/gates/checks holds the run and its result, for every server process, so one repo has one check at a time. It runs only on a clean work tree that stands on the asked commit, before and after.
 * @layer: data
 * @depends: kernel/ports.ts, kernel/run-command.ts, kernel/shared-files.ts, features/gates/logic/ports.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: the checks are looked up at each call (BUG-02)
 */
import type { Clock, CommandRun, Hash, Log, Paths, RepoCheck, RunCommand, SharedFiles } from "../../../kernel/index.ts";
import { CONFIG, RECORDS, type CheckOutcome, type GateStore, type Places, type RunCheck } from "../logic/ports.ts";
import { parseRecord } from "../logic/record.ts";

export interface CheckDeps {
  /** Looked up at each call: a getter can give what the config says now. */
  readonly checks: Readonly<Record<string, RepoCheck>>;
  files: SharedFiles;
  places: Pick<Places, "head" | "moves" | "unclean">;
  paths: Paths;
  clock: Clock;
  hash: Hash;
  log: Log;
  run: RunCommand;
  /** This process, and whether another one still lives. */
  server: { pid: number; alive: (pid: number) => boolean };
}

type Kept = { commit: string; outcome: CheckOutcome };

/** What the file of a repo holds: the last run, and its outcome when it is over. */
interface Run {
  id: string;
  /** Task and revision the run answers for, so the next step gets a run of its own. */
  step: string;
  commit: string;
  command: string;
  /** The words, the limit and the notes, exactly; another entry of the config is another check. */
  entry: string;
  server: number;
  /** The started process; it can outlive its server. */
  child?: number;
  /** Places.moves at the start. */
  moves?: string;
  /** Seen while it ran: the files were not the commit, whatever they are at the end. */
  spoiled?: string;
  /** A run without an outcome counts as lost after this time. */
  until: number;
  outcome?: CheckOutcome;
  /** The outcome each task had last when another run took the place of its own, the newest task last. */
  kept?: Record<string, Kept>;
  /** An outcome that is no pass is told once; the same call after it checks again. */
  told?: true;
}

/** Stopping a command and storing its result may take this long after its limit. */
const LATE = 60_000;
const NAMED = 5;
/** Tasks whose outcome is kept beside the last run; a held one can wait long for the user. */
const TASKS = 200;

function parse(text: string | undefined): Run | undefined {
  try {
    const run = JSON.parse(text ?? "") as Run | null;
    return run && typeof run.id === "string" ? run : undefined;
  } catch {
    // A broken file holds no result; the check runs again.
    return undefined;
  }
}

const taskOf = (run: Run): string => run.step.split(" ")[0];

/** `last` with its outcome moved to the kept ones, for the run that follows it. */
function keptAfter(last: Run | undefined): Record<string, Kept> {
  const { [last ? taskOf(last) : ""]: before, ...others } = last?.kept ?? {};
  const own = last?.outcome ? { commit: last.commit, outcome: last.outcome } : before;
  return Object.fromEntries([...Object.entries(others), ...(last && own ? [[taskOf(last), own] as const] : [])].slice(-TASKS));
}

const fileOf = (paths: Paths, hash: Hash, repo: string) => paths.join(paths.root, RECORDS, "checks", `${hash.sha1(repo)}.json`);

function outcomeOf(command: string, { code, output, problem }: CommandRun, moved?: string): CheckOutcome {
  if (problem) return { problem: output ? `${problem}; it printed last: ${output}` : problem };
  if (moved) return { problem: `its result does not count; while it ran: ${moved}` };
  return { command, output, status: code === 0 ? "passed" : "failed" };
}

export function createCheck(deps: CheckDeps): RunCheck {
  const { files, places, paths, clock, hash, log, run, server } = deps;
  const file = (repo: string) => fileOf(paths, hash, repo);

  /** Why the files on disk are not the commit. */
  const unready = (repo: string, commit: string): string | undefined => {
    if (places.head(repo) !== commit) return `the repository no longer stands on ${commit.slice(0, 7)}`;
    const open = places.unclean(repo);
    if (!open) return "git does not tell whether everything is committed";
    const more = open.length > NAMED ? ` and ${open.length - NAMED} more` : "";
    return open.length ? `there are changes that are in no commit (${open.slice(0, NAMED).join(", ")}${more}); commit them or take them away` : undefined;
  };

  const start = async (repo: string, { command, minutes }: RepoCheck, mine: Run): Promise<void> => {
    /** Changes the run as long as it is the one the file holds. */
    const keep = (more: (last: Run) => Partial<Run>) => files.update(file(repo), (text) => {
      const last = parse(text);
      return last?.id === mine.id ? JSON.stringify({ ...last, ...more(last) }) : undefined;
    });
    const followed = (child: number) => {
      try {
        keep(() => ({ child }));
      } catch (error) {
        log.error(`the process of ${mine.command} in ${repo} was not noted: ${String(error)}`, "gates");
      }
    };
    const { code, output, problem } = await run(command, paths.resolve(paths.root, repo), minutes * 60_000, followed)
      .catch((error: unknown) => ({ code: null, output: "", problem: `it could not be started or followed (${String(error)})` }));
    const after = unready(repo, mine.commit) ?? (places.moves(repo) === mine.moves ? undefined : "the repository was on another commit in between");
    keep(({ spoiled }) => ({ outcome: outcomeOf(mine.command, { code, output, problem }, spoiled ?? after) }));
  };

  return (repo, commit, { task, revision }) => {
    const { checks } = deps;
    const own = Object.hasOwn(checks, repo) ? checks[repo] : undefined;
    if (!own) return { problem: `${CONFIG} names no usable check for it in gates.checks; the user adds {"${repo}": {"command": ["pnpm", "check"], "minutes": 10}}, or mends the entry or the file: command is a list of words` };
    const against = unready(repo, commit);
    const now = clock.now().getTime();
    const command = own.command.join(" ");
    const entry = JSON.stringify([own.command, own.minutes, ...(own.notes ? [own.notes] : [])]);
    const mine: Run = { id: `${server.pid}-${now}`, step: `${task} ${revision}`, commit, command, entry, server: server.pid, until: now + own.minutes * 60_000 + LATE, moves: places.moves(repo) };
    let answer: CheckOutcome | undefined;
    try {
      files.update(file(repo), (text) => {
        const last = parse(text);
        const same = last?.step === mine.step && last.commit === commit && last.entry === entry;
        // Its process counts too: the server can be gone while the command still works in this tree.
        const runs = last && !last.outcome && last.until > now && (server.alive(last.server) || (last.child !== undefined && server.alive(last.child)));
        if (against) {
          answer = { problem: against };
          return runs && !last.spoiled ? JSON.stringify({ ...last, spoiled: against }) : undefined;
        }
        if (runs) {
          answer = { problem: `${last.command} runs there for ${taskOf(last)} on ${last.commit.slice(0, 7)}, until ${new Date(last.until).toISOString()} at the latest`, running: true };
          return undefined;
        }
        if (!same || !last.outcome || last.told) return JSON.stringify({ ...mine, kept: keptAfter(last) });
        answer = last.outcome;
        return "status" in answer && answer.status === "passed" ? undefined : JSON.stringify({ ...last, told: true });
      });
    } catch (error) {
      return { problem: `its result cannot be kept (${error instanceof Error ? error.message : String(error)})` };
    }
    if (answer) return answer;
    start(repo, own, mine).catch((error: unknown) => log.error(`the result of ${command} in ${repo} was lost: ${String(error)}`, "gates"));
    return { problem: `${command} was started and takes at most ${own.minutes} minutes`, running: true };
  };
}

/**
 * RunCheck for the hook, which has a few seconds, and for the report: it runs nothing and says how the last check of this commit for the task
 * ended, a failed or stopped final one included; without one in the file, what the last submission recorded.
 */
export function createKeptCheck({ files, paths, hash, store }: Pick<CheckDeps, "files" | "paths" | "hash"> & { store: Pick<GateStore, "read"> }): RunCheck {
  return (repo, commit, { task }) => {
    try {
      const last = parse(files.read(fileOf(paths, hash, repo)));
      const own = last && keptAfter(last)[task];
      if (own?.commit === commit) return own.outcome;
      const parsed = parseRecord(store.read(task) ?? "", task);
      const recorded = "record" in parsed ? parsed.record.history.flatMap((entry) => entry.review?.checks ?? []).filter((c) => c.repo === repo && c.commit === commit).at(-1) : undefined;
      if (recorded && recorded.status !== "not-run") return { command: recorded.command, output: recorded.output, status: recorded.status };
      return { problem: "no result of a check is kept for this commit" };
    } catch (error) {
      return { problem: `its result cannot be read (${error instanceof Error ? error.message : String(error)})` };
    }
  };
}
