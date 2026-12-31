/*
 * ---metadata---
 * type: test
 * @description: GAT-06 AC1 and AC2, the parts under the use cases: one run per repo over several server processes, results that count only for their step, commit and an unchanged tree, the command runner (limit, held output, environment), the config entry, and the workspace config closed to a bound session (decision 7).
 * @depends: features/gates/index.ts, infra/config.ts, infra/run-command.ts, testkit/gate-checks.test.ts, testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-06a)
 */
import assert from "node:assert/strict";
import { mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import * as gates from "./features/gates/index.ts";
import { createConfig } from "./infra/config.ts";
import { createRunCommand, processAlive } from "./infra/index.ts";
import { checked, git, node } from "./testkit/gate-checks.test.ts";
import { HOSTS, hosts } from "./testkit/gate-hosts.test.ts";
import { code, INPUT, record } from "./testkit/gate-tasks.test.ts";

const said = (out: { ok: true } | gates.Refusal) => (out.ok ? "ok" : `${out.code} ${out.reason}`);
const SLOW = "setTimeout(() => console.log('late'), 1500)";

test("AC1: a second server waits for the run of the first and gets its result", async () => {
  const t = checked();
  t.checks["repos/app"] = node(SLOW);
  t.commit();
  const [one, two] = [t.server(1), t.server(2)];
  assert.equal(code(t.submit(one)), "check-running");
  assert.match(said(t.submit(two)), /^check-running .* runs there for EDT-06 on [0-9a-f]{7}, until /);
  assert.equal(t.ran.length, 1);
  assert.equal(record(await t.until(() => t.submit(two))).gate, "review");
  assert.equal(t.ran.length, 2, "app once, lib once");
});

test("AC1: a run is lost with its server and its process or after its time, and starts again (review 1 F3)", async () => {
  const t = checked();
  t.checks["repos/app"] = node(SLOW);
  t.commit();
  t.submit(t.server(1));
  assert.match(said(t.submit(t.server(2, (pid) => pid !== 1))), /^check-running .* runs there for EDT-06/);
  assert.equal(t.ran.length, 1, "its server is gone, the command still works in the tree");
  assert.equal(code(t.submit(t.server(2, () => false))), "check-running");
  assert.equal(t.ran.length, 2, "both are gone");
  assert.equal(code(t.submit(t.server(3, () => true, () => new Date(Date.now() + 3 * 60_000)))), "check-running");
  assert.equal(t.ran.length, 3, "its time is over");
  await t.until(() => t.submit());
});

test("AC2: a result does not count when a commit or a file came in while the check ran", async () => {
  const t = checked();
  t.checks["repos/app"] = node(SLOW);
  t.commit();
  assert.equal(code(t.submit()), "check-running");
  t.put("repos/app/late.ts");
  assert.match(said(t.submit()), /^no-check .*in no commit \(late\.ts\)/);
  git(t.at("repos/app"), "clean", "-fdq");
  assert.equal(code(t.submit()), "check-running", "taken back before the end (review 1 F2)");
  await t.ended();
  assert.match(said(t.submit()), /^no-check .*its result does not count; while it ran: there are changes/);

  assert.equal(code(t.submit()), "check-running");
  t.put("repos/app/late.ts");
  const next = t.commit();
  assert.match(said(t.submit()), /^check-running .* runs there for EDT-06/, "one check at a time in a repo");
  const task = record(await t.until(() => t.submit()));
  assert.equal(task.history.at(-1)?.review?.commits?.["repos/app"], next);
  assert.equal(t.ran.at(-2), `repos/app ${next}`);
});

test("AC2: a result does not count when the repo was on another commit in between, seen or not (review 2 F2)", async () => {
  const t = checked();
  t.checks["repos/app"] = node(SLOW);
  const head = t.commit();
  assert.equal(code(t.submit()), "check-running");
  git(t.at("repos/app"), "checkout", "-q", t.bases["repos/app"]);
  assert.equal(code(t.submit()), "obsolete");
  git(t.at("repos/app"), "checkout", "-q", head);
  await t.ended();
  assert.match(said(t.submit()), /^no-check .*does not count; while it ran: the repository was on another commit in between/);
  assert.equal(record(await t.until(() => t.submit())).gate, "review");
});

test("AC2: a result counts for one step only", async () => {
  const t = checked();
  t.commit();
  await t.until(() => t.submit());
  assert.equal(t.ran.length, 2);
  assert.equal(code(t.verdict()), "check-running", "the pass checks the same commit again");
  assert.equal(record(await t.until(() => t.verdict())).gate, "done");
  assert.equal(t.ran.length, 4);
});

test("AC1: another entry of the config is another check, also when it reads the same (review 1 F5)", async () => {
  const t = checked();
  const print = "console.log(process.argv.slice(1).length)";
  t.checks["repos/app"] = { command: [process.execPath, "-e", print, "a b"], minutes: 1 };
  t.checks["repos/lib"] = node("process.exit(1)");
  t.commit();
  assert.equal(code(await t.until(() => t.submit())), "check-failed");
  t.checks["repos/app"] = { command: [process.execPath, "-e", print, "a", "b"], minutes: 1 };
  t.checks["repos/lib"] = node("1");
  assert.equal(record(await t.until(() => t.submit())).history.at(-1)?.review?.checks?.[0].output, "2");
});

test("AC1: the runner ends a command that ignores its limit, and one whose output is held", async () => {
  const run = createRunCommand(dirname(process.execPath), 150);
  const cwd = mkdtempSync(join(tmpdir(), "gat06-"));
  const stuck = await run([process.execPath, "-e", "process.on('SIGTERM', () => {}); console.log(process.pid); setInterval(() => {}, 1000)"], cwd, 3000);
  assert.deepEqual([stuck.code, /time limit/.test(stuck.problem ?? ""), processAlive(Number(stuck.output))], [null, true, false], "ended, not left behind");
  const began = Date.now();
  const held = await run([process.execPath, "-e", "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 9000)'], { stdio: 'inherit' }); console.log('left'); process.exit(0)"], cwd, 8000);
  assert.deepEqual([held, Date.now() - began < 8000], [{ code: 0, output: "left" }, true], "before the other process lets go (review 1 F7)");
  assert.match((await run(["node", "a\0b"], cwd, 5000)).problem ?? "", /^node did not start /, "review 1 F6");
  const long = await run([process.execPath, "-e", "console.log('a'.repeat(20000) + 'end')"], cwd, 5000);
  assert.deepEqual([long.output.length <= 8000, long.output.endsWith("end")], [true, true]);
});

test("AC1: the command sees neither the git nor the rheingold variables of the server, and finds the programs next to node", async () => {
  const kept = { ...process.env };
  Object.assign(process.env, { GIT_DIR: "/elsewhere", RHEINGOLD_CHILD: "1", PATH: "/usr/bin" });
  try {
    const run = createRunCommand(dirname(process.execPath));
    const out = await run(["node", "-e", "console.log([process.env.GIT_DIR, process.env.RHEINGOLD_CHILD, process.env.HOME === undefined].join())"], tmpdir(), 5000);
    assert.deepEqual(out, { code: 0, output: ",,false" });
  } finally {
    for (const name of ["GIT_DIR", "RHEINGOLD_CHILD"]) delete process.env[name];
    Object.assign(process.env, kept);
  }
});

test("AC1: gates.checks of the config: words and minutes; an unusable entry is left out", () => {
  const root = mkdtempSync(join(tmpdir(), "gat06-"));
  const read = (gate: unknown) => (writeFileSync(join(root, "rheingold.config.json"), JSON.stringify({ gates: gate })), createConfig(root, {}).gates);
  const checks = { a: { command: ["pnpm", "check"], minutes: 20 }, b: { command: ["x"] }, c: { command: "pnpm check" }, d: { command: [] }, e: { command: ["x", 3] }, f: { command: ["x"], minutes: 9999 }, g: "x" };
  assert.deepEqual(read({ checks })?.checks, { a: { command: ["pnpm", "check"], minutes: 20 }, b: { command: ["x"], minutes: 10 }, f: { command: ["x"], minutes: 120 } });
  assert.deepEqual(read({ roles: {} }), { roles: {} });
});

test("decision 7: a session bound to a task does not change the workspace config, on every host", async () => {
  const t = checked();
  const h = hosts(t);
  for (const host of HOSTS) {
    h.start(host, `dev-${host}`, "engineer");
    assert.equal(h.write(host, `dev-${host}`, "rheingold.config.json").allow, true, `${host}: a free session`);
    assert.equal((await h.call(host, `dev-${host}`, "gate_open", { task: "EDT-06", plan: INPUT.plan, repos: INPUT.repos, ui: false })).ok, true);
    const refused = h.write(host, `dev-${host}`, "rheingold.config.json");
    assert.match(refused.allow ? "" : refused.reason, /names the roles and checks that EDT-06 is judged by/, host);
    assert.equal(h.write(host, `dev-${host}`, "docs/notes.md").allow, true, `${host}: other files outside stay free`);
  }
  for (const command of ["echo {} > rheingold.config.json", "mv new.json rheingold.config.json", "rm rheingold.config.json"]) assert.equal(h.shell("claude", "dev-claude", command).allow, false, command);
  t.put("rheingold.config.json", "{}");
  for (const command of ["rm *.json", "sed -i '' s/a/b/ *.config.json", "npx prettier --write rheingold.config.json", "prettier -w *.json", "biome check --write rheingold.config.json"]) assert.equal(h.shell("claude", "dev-claude", command).allow, false, command);
  for (const command of ["cat rheingold.config.json", "rm -rf docs/**/src", "touch docs/a.json", "npx prettier --write docs/a.json", "npx prettier --check rheingold.config.json", "plutil -lint rheingold.config.json", "pnpm test", "jq . rheingold.config.json", "git diff rheingold.config.json"]) assert.equal(h.shell("claude", "dev-claude", command).allow, true, command);
});

test("decision 7: also while the task of the session cannot be judged; a formatter writes in a task repo only for a developer who may (review 2 F8)", async () => {
  const t = checked({ "repos/app/src/a.ts": "x\n" });
  const h = hosts(t);
  for (const [id, persona] of [["dev", "engineer"], ["rev", "critic"]] as const) {
    h.start("claude", id, persona);
    assert.equal((await h.call("claude", id, "gate_open", { task: "EDT-06", plan: INPUT.plan, repos: INPUT.repos, ui: false })).ok, true);
  }
  const format = (id: string, flag: string) => h.shell("claude", id, `cd repos/app && npx prettier ${flag} src/a.ts`).allow;
  assert.deepEqual([format("dev", "--write"), format("rev", "--write"), format("rev", "--check")], [true, false, true]);
  renameSync(t.at("repos/lib"), t.at("repos/away"));
  assert.equal(h.shell("claude", "dev", "npx prettier --write rheingold.config.json").allow, false);
  assert.equal(h.shell("claude", "dev", "npx prettier --check rheingold.config.json").allow, true);
});
