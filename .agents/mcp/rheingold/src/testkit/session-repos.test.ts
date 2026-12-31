/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): a workspace with two pushed git repositories, `app` and `lib`, and one session whose hook events run through the real rules, as Codex patches or shell commands (REL-04b).
 * @depends: hosts/index.ts, infra/index.ts, plugins.ts, testkit/config.test.ts, testkit/hooks/session-gate.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-04b)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEditSnapshot, runCodex } from "../hosts/index.ts";
import { createConfig } from "../infra/config.ts";
import { createCalendarBridge, createClock, createFileAt, createFs, createHasher, createLog, createPaths } from "../infra/index.ts";
import type { Ctx, HookInfra, Outcome, Payload, SessionView } from "../kernel/index.ts";
import { hookEngine, hookInfra } from "../plugins.ts";
import { fixtureRoot } from "./config.test.ts";
import { readState, writeState } from "./hooks/session-gate.test.ts";

export const HEAD = "/*\n * ---metadata---\n * type: app-source\n * @description: x\n */\n";
export const git = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
let sessions = 0;

export function workspace(state: SessionView = {}, over: Partial<HookInfra> = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "rel04b-")));
  const at = (path: string) => join(root, path);
  for (const name of ["app", "lib"]) {
    mkdirSync(at(name));
    execFileSync("git", ["init", "-q", "--bare", at(`${name}.git`)]);
    git(at(name), "init", "-q", "-b", "main");
    for (const file of ["a.ts", "b.ts"]) writeFileSync(at(`${name}/${file}`), `${HEAD}export const x = 1;\n`);
    writeFileSync(at(`${name}/.gitignore`), "out/\n");
    git(at(name), "add", "-A");
    git(at(name), "commit", "-qm", "c");
    git(at(name), "remote", "add", "origin", at(`${name}.git`));
    git(at(name), "push", "-q", "-u", "origin", "main");
  }
  const ctx: Ctx = { config: createConfig(fixtureRoot()), paths: createPaths(root), clock: createClock(), hash: createHasher(), log: createLog() };
  const engine = hookEngine(ctx, { ...hookInfra(ctx, { fs: createFs(), calendar: createCalendarBridge(), load: (file) => import(file) }), ...over });
  const deps = { paths: ctx.paths, snapshot: createEditSnapshot(createFs()), fileAt: createFileAt() };
  const session_id = `rel04b-${process.pid}-${sessions++}`;
  writeState(session_id, { persona: "engineer", begun: { provider: "gpt", model: "m" }, ...state });
  const event = (name: string, tool_name: string, tool_input: Record<string, unknown>, id = "1"): Payload => ({ hook_event_name: name, session_id, cwd: root, tool_name, tool_input, tool_use_id: id }) as Payload;
  const patch = (name: string, lines: string[]): Outcome => runCodex(root, event(name, "apply_patch", { command: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n") }), deps, engine);
  const pre = (command: string, id?: string) => engine(event("PreToolUse", "Bash", { command }, id));
  const post = (command: string, id?: string, name = "PostToolUse") => engine(event(name, "Bash", { command }, id));
  /** One shell command: `run` is what it does. */
  const shell = (command: string, run: () => void) => {
    pre(command);
    run();
    post(command);
  };
  const stop = () => {
    const out = engine({ hook_event_name: "Stop", session_id });
    return out.kind === "stop" ? out.text ?? "" : "";
  };
  const end = () => {
    const out = engine({ hook_event_name: "UserPromptSubmit", session_id, prompt: "session end" });
    return out.kind === "context" ? out.text ?? "" : "";
  };
  const repos = () => (readState(session_id).touched ?? []).map((repo) => repo.slice(root.length + 1));
  /** What Stop asks for while the session is ending. It never runs out of blocks here, so an empty answer means nothing is open. */
  const open = () => {
    writeState(session_id, { ...readState(session_id), ending: true, stopBlocks: 0 });
    const text = stop();
    if (!text.includes("session_end has not passed yet")) throw new Error(`Stop did not judge: ${text}`);
    return text.split("\n").slice(1, -2).join("\n");
  };
  /** Files of the session that are open in a repository, by name. */
  const files = (repo: string) => Object.keys(readState(session_id).changes?.[at(repo)]?.files ?? {}).sort();
  const commits = (repo: string) => readState(session_id).changes?.[at(repo)]?.commits.length ?? 0;
  return { root, at, engine, event, patch, pre, post, shell, stop, open, end, repos, files, commits, session_id, state: () => readState(session_id) };
}

/** Changes the one export of a file. */
export const edit = (path: string) => writeFileSync(path, readFileSync(path, "utf8").replace("x = 1", "x = 2"));
