/*
 * ---metadata---
 * type: test
 * @description: GFU-05 AC2 to AC5: the profile lock, the content band, the route table rule and the rule of the gate engine refuse a reading command that writes, let the same command read, and a bracket the lock cannot read does not switch it off. Fixture paths only.
 * @layer: test
 * @depends: features/profile-lock/index.ts, features/content-band/index.ts, features/spawn/index.ts, testkit/gate-flow.test.ts, testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-05)
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { checkBandCommand } from "./features/content-band/index.ts";
import { checkProfileCommand } from "./features/profile-lock/logic/shell.ts";
import { routeShellVerdict } from "./features/spawn/index.ts";
import type { Paths, Verdict } from "./kernel/index.ts";
import { task } from "./testkit/gate-flow.test.ts";
import { hosts } from "./testkit/gate-hosts.test.ts";
import { commit, INPUT, workspace } from "./testkit/gate-tasks.test.ts";

const reason = (verdict: Verdict) => (verdict.allow ? "allowed" : verdict.reason ?? "");

/** Every way of the table onto `file`, from a harmless file. */
const onto = (file: string): string[] => [
  `sort /tmp/a -o ${file}`, `sort -uo ${file} /tmp/a`, `sort --out=${file} /tmp/a`, `uniq /tmp/a ${file}`, `uniq - ${file}`, `sed -n 'w ${file}' /tmp/a`, `sed 's/a/b/w ${file}' /tmp/a`,
  `awk '{print > "${file}"}' /tmp/a`, `awk '{print | "cat > ${file}"}' /tmp/a`, `awk -v f=${file} '{print > f}' /tmp/a`, `find /tmp -fprint ${file}`, `diff --output=${file} /tmp/a /tmp/b`, `less -o ${file} /tmp/a`
];
/** Reads of `file`, one of them with a target elsewhere. */
const reads = (file: string): string[] => [`cat ${file}`, `grep -n x ${file}`, `sort ${file}`, `sort ${file} -o /tmp/x`, `uniq ${file}`, `awk '$3 > 5 {print $1}' ${file}`, `sed -n '/w/p' ${file}`];

const FILE = "knowledge/profile/cv.md";
const paths = { root: "/w", home: "/home/k", resolve: (...parts: string[]) => posix.resolve(...parts), isAbsolute: posix.isAbsolute } as unknown as Paths;
const lock = (command: string) => reason(checkProfileCommand(paths, { dir: "knowledge/profile", userName: "Kim" }, command, "/w"));

test("AC2: the profile lock sees what a reading command writes", () => {
  for (const command of onto(FILE)) assert.match(lock(command), /^Profile lock: /, command);
  for (const command of onto("cv.md")) assert.match(lock(`cd knowledge/profile && ${command}`), /^Profile lock: /, `cd, ${command}`);
  for (const command of onto("profile/cv.md")) assert.match(lock(`cd knowledge && ${command}`), /^Profile lock: /, `cd above, ${command}`);
  for (const command of [
    `F=${FILE}; sort x -o "$F"`, `F=${FILE}; uniq x $F`, `for f in knowledge/profile/*; do sed -i '' s/a/b/ "$f"; done`, `ls -d ${FILE} | xargs sed -i '' s/a/b/`, `ls -d ${FILE} | xargs -I{} sort x -o {}`, `ls -d ${FILE} | xargs uniq x`,
    `echo ${FILE} | awk '{print 1 > $1}'`, `F=${FILE} awk 'BEGIN {print 1 > ENVIRON["F"]}'`, `echo ${FILE} | awk '{system("rm " $1)}'`, `echo 'w ${FILE}' | sed -f - x`, `uniq -- -input ${FILE}`, `uniq -- +1 ${FILE}`, `F=${FILE}; awk 'BEGIN {print > ARGV[1]}' "$F" -e '$F'`, `F=${FILE}; awk -e 'BEGIN {print > ARGV[1]}' "$F"`, `F=knowledge/profile; awk 'BEGIN {print > ARGV[1]}' "$F/print(1)"`, `cd knowledge/profile && awk 'BEGIN {x = 4. / 2; print 1 > "cv.md"; x = 4 / 2}'`, `awk 'BEGIN {print > ARGV[1]}' ${FILE} -e md`, "cd knowledge && awk -F profile/cv.md 'BEGIN {print 1 > FS}'",
    "find knowledge -name cv.md -rm", "cd knowledge/profile && file -C -m x"
  ]) assert.match(lock(command), /^Profile lock: /, command);
});

test("AC2: the profile lock sees what a reading command writes, a folder with a space", () => {
  const spaced = (command: string) => reason(checkProfileCommand(paths, { dir: "knowledge/my profile", userName: "Kim" }, command, "/w"));
  for (const command of ["sort x -o 'my profile/cv.md'", "sed -n 's/w/x/w my profile/cv.md' x", "awk '{print > \"my profile/cv.md\"}' x"]) assert.match(spaced(`cd knowledge && ${command}`), /^Profile lock: /, command);
});

test("AC2: the profile lock leaves reading free", () => {
  for (const command of [
    ...reads(FILE), `cat ${FILE} | awk '{print $1 | "sort"}'`, `cat ${FILE} | awk '{print $1 > "/tmp/x"}'`, `grep -l x ${FILE} | xargs awk '{print $1}'`, `cat ${FILE}; find /tmp -name x -exec cat {} +`, `cat ${FILE}; sed -i '' 's/x$/y/' /tmp/a`,
    "sort a -o b", "awk '{print > \"b\"}' a", "sed -i '' s/a/b/ notes.md"
  ]) assert.equal(lock(command), "allowed", command);
});

test("AC3: a bracket does not switch the lock off", () => {
  for (const word of ["'a['", "'[z-a]'", "a["]) {
    assert.match(lock(`rm ${FILE} ${word}`), /^Profile lock: "rm"/, word);
    assert.match(lock(`rm ${word} ${FILE}`), /^Profile lock: "rm"/, word);
    assert.equal(lock(`rm notes.md ${word}`), "allowed", word);
  }
  assert.match(lock(`python3 - <<'EOF'\nnames = [\n  "${FILE}",\n  "notes.md"\n]\nopen(names[0], "w")\nEOF`), /^Profile lock: "python3"/);
  assert.match(lock("rm knowledge/pro[f]ile/cv.md"), /^Profile lock: /);
});

test("AC4: content files and the route table", () => {
  const month = "content/2026-11/2026-11.md";
  const table = ".agents/spawn-routes.md";
  const band = (command: string) => reason(checkBandCommand(/\d{4}-\d{2}\.md/i, command));
  const route = (command: string) => reason(routeShellVerdict(command));
  for (const command of [...onto(month), `sed -I '' s/a/b/ ${month}`, `find . -name 2026-11.md -ok rm {} +`]) assert.match(band(command), /^Content band: /, command);
  for (const command of [...onto(table), `sed -I '' s/a/b/ ${table}`]) assert.match(route(command), /^Route table: /, command);
  for (const command of [...reads(month), "sort a -o b"]) assert.equal(band(command), "allowed", command);
  for (const command of [...reads(table), "sort a -o b"]) assert.equal(route(command), "allowed", command);
});

test("AC5: records of the gate engine, in a session without a task", () => {
  const w = workspace();
  const h = hosts(w);
  mkdirSync(join(w.root, ".agents/gates"), { recursive: true });
  writeFileSync(join(w.root, ".agents/gates/A.json"), "{}");
  h.start("claude", "free", "engineer");
  const run = (command: string) => reason(h.shell("claude", "free", command));
  const record = ".agents/gates/A.json";
  for (const command of [...onto(record), ...onto("A.json").map((c) => `cd .agents/gates && ${c}`), ...onto("gates/A.json").map((c) => `cd .agents && ${c}`), `sed -I '' s/a/b/ ${record}`, "find .agents/gates -name A.json -rm", `find /tmp -name a -exec sort {} -o ${record} \\;`, `toString; sort x -o ${record}`, `uniq -- -input ${record}`, `awk -F ${record} 'BEGIN {print 1 > FS}'`]) {
    assert.match(run(command), /^Gates: .*only the engine writes there/, command);
  }
  for (const command of [...reads(record), `jq .gate ${record}`, "sort docs/a -o docs/b", "awk '{print > \"docs/b\"}' docs/a"]) assert.equal(run(command), "allowed", command);
  assert.deepEqual(h.errors, []);
});

test("AC5: records of the gate engine, a task that is approved and not implementing", async () => {
  const w = workspace();
  for (const repo of INPUT.repos) commit(join(w.root, repo));
  const h = hosts(w);
  const open = { task: "EDT-06", plan: INPUT.plan, repos: INPUT.repos, ui: false };
  for (const [id, persona] of [["plan", "planner"], ["dev", "engineer"]]) h.start("claude", id, persona);
  assert.equal((await h.call("claude", "plan", "gate_open", open)).ok, true);
  h.prompt("claude", "plan", "approve EDT-06");
  assert.equal((await h.call("claude", "dev", "gate_open", open)).ok, true);
  const run = (command: string) => reason(h.shell("claude", "dev", command));
  for (const command of onto("repos/app/a.ts")) assert.match(run(command), /repos\/app\/a\.ts belongs to EDT-06\. EDT-06 is approved, not implementing/, command);
  for (const command of [...reads("repos/app/a.ts"), "find repos/app -name '*.ts' -exec grep -l x {} +"]) assert.equal(run(command), "allowed", command);
});

test("AC5: records of the gate engine, a session of a task sees them as changes of its repo", async () => {
  const t = await task();
  const run = (command: string) => reason(t.h.shell("claude", "dev", command));
  for (const command of onto("repos/app/a.ts")) assert.equal(run(command), "allowed", command);
  await t.submit();
  for (const command of [...onto("repos/app/a.ts"), ...onto("a.ts").map((c) => `cd repos/app && ${c}`)]) assert.match(run(command), /repos\/app.* belongs to EDT-06/, command);
  for (const command of [...reads("repos/app/a.ts"), "find repos/app -name '*.ts' -exec grep -l x {} +", "find repos/app -exec awk '{print $1}' {} +"]) assert.equal(run(command), "allowed", command);
});
