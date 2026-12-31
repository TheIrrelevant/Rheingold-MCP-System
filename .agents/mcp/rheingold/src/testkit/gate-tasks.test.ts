/*
 * ---metadata---
 * type: test
 * @description: Test kit (no tests): a temp workspace for the gate engine with two plan files and two git repositories; `boot` is one process on it, with real files, locks and git.
 * @depends: features/gates/index.ts, infra/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, moved out of src/gat-02.test.ts (GAT-02a review 1)
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as gates from "../features/gates/index.ts";
import { createFs, createGit, createPaths, createSharedFiles, fixedClock } from "../infra/index.ts";

export const roles = { planner: ["planner"], developer: ["engineer", "builder"], reviewer: ["critic"], ux: ["uxer"] };
export const agent = (persona: string): gates.Actor => ({ kind: "agent", session: `s-${persona}`, persona });
export const user: gates.Actor = { kind: "user", session: "s-user" };
export const SHA = "a".repeat(64);
export const BASE = "b".repeat(40);
export const NOW = "2026-12-22T12:00:00.000Z";
export const INPUT: gates.OpenInput = { id: "EDT-06", plan: "docs/plan.md", repos: ["repos/lib", "repos/app"], ui: false };
/** Two different commits, so a swapped or repeated one shows (review 2 F15). */
export const BASES = { "repos/app": BASE, "repos/lib": "c".repeat(40) };

export const gitInit = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
};

/** Commits everything in the repo and returns the commit. */
export const commit = (dir: string): string => {
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
  // Its own content, so two repos never share a commit id (GAT-02b review 1, F6).
  writeFileSync(join(dir, "name.txt"), dir);
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "c");
  return git("rev-parse", "HEAD");
};

export function workspace() {
  const root = mkdtempSync(join(tmpdir(), "gat02-"));
  const locks = mkdtempSync(join(tmpdir(), "gat02-locks-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs/plan.md"), "# plan\n");
  writeFileSync(join(root, "docs/other.md"), "# other\n");
  for (const repo of ["repos/app", "repos/lib"]) gitInit(join(root, repo));
  mkdirSync(join(root, "repos/app/src"));
  const files = createSharedFiles(root, locks);
  const boot = (): gates.GateDeps => {
    const paths = createPaths(root);
    return { store: gates.createGateStore(createSharedFiles(root, locks), paths), places: gates.createPlaces(createFs(), createGit(), paths), clock: fixedClock(new Date(NOW)), roles };
  };
  const file = (id: string) => join(root, ".agents/gates", `${id}.json`);
  return { root, locks, files, boot, file, read: (id = "EDT-06") => readFileSync(file(id), "utf8") };
}

/** Runs `body` (with `gates` and `deps` in scope) in `n` processes at once; each prints one line. */
export function processes(w: ReturnType<typeof workspace>, n: number, body: string): Promise<string[]> {
  const module = (path: string) => JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", path)).href);
  const code = `
    const gates = await import(${module("features/gates/index.ts")});
    const { createFs, createGit, createPaths, createSharedFiles } = await import(${module("infra/index.ts")});
    const paths = createPaths(${JSON.stringify(w.root)});
    const deps = { store: gates.createGateStore(createSharedFiles(${JSON.stringify(w.root)}, ${JSON.stringify(w.locks)}), paths), places: gates.createPlaces(createFs(), createGit(), paths), clock: { now: () => new Date() }, roles: ${JSON.stringify(roles)} };
    ${body}`;
  return Promise.all(Array.from({ length: n }, () => new Promise<string>((done) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.on("data", (d) => (text += d)).on("close", () => done(text.trim()));
  })));
}

export const record = (out: gates.Result<{ record: gates.TaskRecord }>) => (out.ok ? out.record : assert.fail(JSON.stringify(out)));
export const code = (out: { ok: true } | gates.Refusal) => (out.ok ? "ok" : out.code);
