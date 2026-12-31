/*
 * ---metadata---
 * type: test
 * @description: GAT-05c, AC4: existing tests open only with the user's approve tests <task>, for that task and turn, and the task remembers it; a repo of the task is pushed when the task is done. And gate_open for a reviewer, who selects and does not create.
 * @layer: test
 * @depends: testkit/gate-flow.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: the counterexamples of review 1
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createSessionStore } from "./features/session/index.ts";
import { memoryTempStore } from "./infra/fakes.ts";
import { commandTargets } from "./kernel/index.ts";
import { task } from "./testkit/gate-flow.test.ts";
import { HOSTS, hosts } from "./testkit/gate-hosts.test.ts";
import { INPUT, workspace } from "./testkit/gate-tasks.test.ts";

const reason = (verdict: { allow: boolean; reason?: string }) => (verdict.allow ? "allowed" : verdict.reason ?? "");
const OPEN = { task: INPUT.id, plan: INPUT.plan, repos: INPUT.repos, ui: false };
const OLD = "repos/app/src/old.test.ts";
/** The base commit of the task has two tests and a source file. */
const withTests = () => task({}, undefined, (root) => {
  mkdirSync(join(root, "repos/app/tests/unit"), { recursive: true });
  for (const path of [OLD, "repos/app/tests/unit/deep.ts", "repos/app/src/a.ts"]) writeFileSync(join(root, path), "x\n");
});

test("AC4: approve tests EDT-06 -> existing test change authorized for that task and turn", async () => {
  const t = await withTests();
  const write = () => reason(t.h.write("claude", "dev", join(t.w.root, OLD)));
  assert.match(write(), /old\.test\.ts is a test from before EDT-06.*approve tests EDT-06/s);
  const { revision } = t.record();
  assert.match(t.h.prompt("claude", "dev", "approve tests EDT-06"), /may be changed until the user's next message/);
  assert.equal(write(), "allowed");
  assert.deepEqual([t.record().revision, t.record().history.at(-1)?.event, t.record().gate], [revision + 1, "allow-tests", "implementing"]);
  t.h.prompt("claude", "dev", "go on");
  assert.match(write(), /is a test from before/, "stale permission");
  await t.found();
  assert.match(write(), /is a test from before/, "between the rounds too");
  t.h.prompt("claude", "dev", "ok, approve tests EDT-06");
  assert.equal(write(), "allowed");
});

test("AC4: wrong target, an agent's text or an unclear sentence opens nothing", async () => {
  const t = await withTests();
  const write = () => reason(t.h.write("claude", "dev", join(t.w.root, OLD)));
  assert.match(t.h.prompt("claude", "dev", "approve tests EDT-07"), /tests of EDT-07 stay closed: EDT-07 is not open/);
  for (const prompt of ["approve EDT-06", "approve tests", "should I approve tests EDT-06?", "approve tests EDT-06 if they fail", "> approve tests EDT-06", "don't approve tests EDT-06", "approve tests EDT-06, but do not change the tests", "approve tests EDT-06 and go on"]) {
    t.h.prompt("claude", "dev", prompt);
    assert.match(write(), /is a test from before/, prompt);
  }
  assert.equal(t.record().history.some((e) => e.event === "allow-tests"), false);
  assert.deepEqual([commandTargets("approve tests EDT-06", "approve"), commandTargets("approve EDT-06", "approve tests")], [[], []], "one phrase never opens the other");
  t.h.prompt("claude", "other", "approve tests EDT-06");
  assert.match(write(), /is a test from before/, "said in another session");
  t.h.store("claude").patch("dev", "gates", "testsApproved", ["EDT-07"]);
  assert.match(write(), /is a test from before/, "open for another task");
});

test("AC4: which commands reach an existing test, and which do not", async () => {
  const t = await withTests();
  for (const path of ["fresh/src/old.test.ts", "other/src/b.ts"]) {
    mkdirSync(join(t.w.root, path, ".."), { recursive: true });
    writeFileSync(join(t.w.root, path), "y\n");
  }
  const run = (command: string) => reason(t.h.shell("claude", "dev", command));
  for (const command of [
    `sed -i '' s/a/b/ ${OLD}`, "sed -i '' s/a/b/ repos/app/src/*.test.ts", `echo x > ${OLD}`, `rm ${OLD}`, "rm -rf repos/app/src", "rm -rf repos/app", "rm -rf repos/app/tests", `mv ${OLD} repos/app/src/new.test.ts`, `mv repos/app/src/a.ts ${OLD}`,
    "git -C repos/app checkout -- src/old.test.ts", "cd repos/app && git rm -r src", "find repos/app/src -name '*.ts' -delete",
    "git -C repos/app restore -- src", "git -C repos/app checkout HEAD~1 src", "git -C repos/app mv src lib", "cp -R fresh/src repos/app/", "cp -R fresh/. repos/app", "rsync -a fresh/src/ repos/app/src",
    "git -C repos/app restore -S -Wq -- src", "git -C repos/app restore -SW src", "rsync -a --delete other/ repos/app/", "rsync -a --delete-after other/src repos/app", "git -C repos/app mv src/a.ts src/old.test.ts"
  ]) assert.match(run(command), /is a test from before EDT-06/, command);
  for (const command of ["echo x > repos/app/src/new.test.ts", "echo x > repos/app/src/a.ts", "rm repos/app/src/a.ts", "mkdir -p repos/app/tests/new repos/app/tests/unit", "cp /tmp/x repos/app/src/", "git -C repos/app stash", "git -C repos/app checkout main", "git -C repos/app restore --staged src", "git -C repos/app restore -qS src", "git -C repos/app reset HEAD -- src", "git -C repos/app mv name.txt src/", "git -C repos/app clean -fd src", "rsync -a other/ repos/app/", "cp -R other/src repos/app/", `cat ${OLD}`]) assert.equal(run(command), "allowed", command);
  writeFileSync(join(t.w.root, "repos/app/src/new.test.ts"), "x\n");
  assert.equal(run("rm repos/app/src/new.test.ts"), "allowed", "a test of this task");
});

test("AC4: premature push -> denied on every host, done -> allowed", async () => {
  const t = await task();
  for (const host of HOSTS) {
    t.h.start(host, "p", "engineer");
    t.h.store(host).patch("p", "gates", "gateTask", "EDT-06");
    assert.match(reason(t.h.shell(host, "p", "git push", "repos/app")), /repos\/app belongs to EDT-06, which is implementing/, host);
  }
  const run = (command: string, id = "dev") => reason(t.h.shell("claude", id, command));
  const pushes = ["git -C repos/lib push origin HEAD", "cd repos/app && git commit -m x && git push", "cd repos/app; git push --force-with-lease", "git --git-dir=repos/app/.git push", "git --git-dir repos/app/.git push", "git -C repos/app push --dry-run --no-dry-run", "git -C repos/app push -onotify", "git -C repos/app push -o -n", "git -C repos/app push -fo ci.skip"];
  for (const command of pushes) assert.match(run(command), /is pushed when the task is done/, command);
  for (const command of ["git -C repos/app push --dry-run", "git -C repos/app push -nv", "git -C repos/app push -vno x", "git -C repos/app --git-dir=../../docs/x/.git push", "cd docs && git push", "git -C repos/app fetch"]) assert.equal(run(command), "allowed", command);
  await t.submit();
  assert.match(run(pushes[0]), /which is review/);
  await t.verdict({ verdict: "pass" });
  assert.match(run(pushes[0]), /allowed/);
});

test("decision 17: a reviewer selects an open task before the verdict, and creates none", async () => {
  const w = workspace();
  const h = hosts(w);
  h.start("claude", "rev", "critic");
  h.start("claude", "brand", "karl");
  assert.equal((await h.call("claude", "rev", "gate_open", OPEN)).code, "not-allowed");
  assert.throws(() => w.read(), /ENOENT/);
  const t = await task();
  await t.submit();
  const before = t.w.read();
  assert.equal((await t.h.call("claude", "rev", "gate_open", OPEN)).created, false);
  assert.match(reason(t.h.write("claude", "rev", t.file)), /critic is no developer/);
  assert.equal(t.w.read(), before);
  t.h.start("claude", "brand", "karl");
  assert.equal((await t.h.call("claude", "brand", "gate_open", OPEN)).code, "not-allowed");
  await t.verdict({ verdict: "pass" });
  assert.equal(t.record().gate, "done", "selecting is no work on the task");
  t.h.start("claude", "late", "critic");
  assert.match((await t.h.call("claude", "late", "gate_open", OPEN)).reason, /EDT-06 is done/);
  assert.equal(t.h.bound("claude", "late"), undefined);
});

test("AC4: a permission given while a newer prompt began stays closed (review 1 F4)", () => {
  const temp = memoryTempStore();
  const store = createSessionStore(temp);
  store.beginTurn("s", "one");
  store.patch("s", "gates", "testsApproved", ["EDT-06"]);
  assert.deepEqual(store.read("s").testsApproved, ["EDT-06"]);
  // Another process takes the next prompt.
  temp.write("turn", "s", "two");
  assert.throws(() => createSessionStore(temp).patch("s", "gates", "testsApproved", ["EDT-06"]), /a newer prompt/);
  assert.equal(store.read("s").testsApproved, undefined);
  store.patch("s", "gates", "gateTask", "EDT-06");
  assert.equal(store.read("s").gateTask, "EDT-06", "what is no permission is kept");
});
