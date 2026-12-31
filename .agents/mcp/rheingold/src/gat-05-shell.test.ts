/*
 * ---metadata---
 * type: test
 * @description: GAT-05b, shell commands (AC3): which command forms count as a write in a task repo, what a session without the right to write may still run, moves between repositories, the closed folder of the records, and the words the five hosts use.
 * @layer: test
 * @depends: testkit/gate-flow.test.ts, testkit/gate-hosts.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a glob needs its files (review 2 F19)
 */
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { task } from "./testkit/gate-flow.test.ts";
import { HOSTS, hosts } from "./testkit/gate-hosts.test.ts";
import { gitInit, workspace } from "./testkit/gate-tasks.test.ts";

const reason = (verdict: { allow: boolean; reason?: string }) => (verdict.allow ? "allowed" : verdict.reason ?? "");

/** Commands that change repos/app, run in the workspace root unless they change the folder. */
const WRITES = [
  "echo x > repos/app/a.ts", "echo x >> repos/app/a.ts", "cat > repos/app/a.ts <<'EOF'\nx\nEOF", "cd repos/app && cat <<EOF > src/a.ts\nx\nEOF",
  "echo x | tee -a repos/app/a.ts", "sed -i '' 's/a/b/' repos/app/a.ts", "sed -i.bak -e 's/a/b/' repos/app/a.ts", "perl -pi -e 's/a/b/' repos/app/a.ts",
  "cp /tmp/a.ts repos/app/", "cp -t repos/app /tmp/a.ts", "mv /tmp/a.ts repos/app/a.ts", "mv repos/app/a.ts /tmp/", "rm -rf repos/app/src", "rm repos/app/src/*.ts",
  "rm -rf repos", "rm -rf repos/*/src", "touch repos/app/a.ts", "chmod +x repos/app/a.sh", "dd if=/dev/zero of=repos/app/a", "find repos/app -name '*.ts' -delete",
  "find repos/app -name a -exec rm {} +", "git -C repos/app checkout -- a.ts", "cd repos/app; git stash", "cd repos/app && git reset --hard",
  "node fix.mjs repos/app/a.ts", "python3 /tmp/fix.py --out=repos/app/a.ts", "bash fix.sh repos/app/a.ts", "bash -c 'echo x > repos/app/a.ts'", "bash <<'EOF'\nrm repos/app/a.ts\nEOF",
  "python3 - <<'EOF'\np='repos/app/a.ts'; s=open(p).read()\nopen(p,'w').write(s)\nEOF", "cd repos/app && python3 -c 'open(\"src/a.ts\", \"w\").write(\"x\")'",
  "node -e 'require(\"fs\").writeFileSync(\"repos/app/a.ts\", \"\")'", "if true; then rm repos/app/a.ts; fi", "cd ~ && cd - ; rm $PWD/repos/app/a.ts; rm ./a", "FOO=1 sudo rm repos/app/a.ts"
];
/** Commands a reviewer needs. */
const READS = [
  "cat repos/app/a.ts", "cd repos/app && git status && git diff HEAD~1 && git log --oneline", "git -C repos/app show HEAD", "cd repos/app && git stash list",
  "cd repos/app && node --experimental-strip-types --test src/a.test.ts", "cd repos/app && npm run -s check:arch", "cd repos/app && npx tsc -p . --noEmit 2>&1 | tail -3",
  "cp -R repos/app/src /tmp/copy", "grep -rn x repos/app > /tmp/out.txt", "sed -n 1,20p repos/app/a.ts", "find repos/app -name '*.ts' -exec grep -l x {} +",
  "node -e 'process.stdout.write(\"repos/app/a.ts\")'", "python3 -c 'print(open(\"repos/app/a.ts\").read())'", "cd repos/app && python3 -m pytest tests/a.py", "echo x > docs/note.md 2>/dev/null",
  "cd repos/app && node src/hook.ts git", "rm -rf /tmp/copy", "git -C repos/app commit -m 'rm repos/app/a.ts > x'"
];

test("AC3: shell write to a task repo -> denied without the right, allowed with it", async () => {
  const t = await task();
  const run = (command: string) => reason(t.h.shell("claude", "dev", command));
  for (const command of [...WRITES, ...READS, "cd repos/app && git add a.ts && git commit -m x"]) if (!/repos(?: |$)|\*\/src/.test(command)) assert.equal(run(command), "allowed", command);
  await t.submit();
  for (const command of WRITES) assert.match(run(command), /waits for the verdict/, command);
  for (const command of READS) assert.equal(run(command), "allowed", command);
});

test("AC3: cross-repo move -> entire operation denied", async () => {
  const t = await task();
  gitInit(join(t.w.root, "repos/other"));
  const run = (command: string) => reason(t.h.shell("claude", "dev", command));
  for (const command of ["mv repos/app/a.ts repos/other/", "cd repos/other && mv a.ts b.ts ../app/src", "echo ok && mv repos/other/a.ts repos/app/a.ts && echo x > docs/a.md"]) assert.match(run(command), /only one of them belongs to EDT-06/, command);
  for (const command of ["mv repos/app/a.ts repos/lib/a.ts", "mv docs/a.ts repos/app/", "cp repos/other/a.ts repos/app/", "mv repos/other/a.ts repos/other/b.ts"]) assert.equal(run(command), "allowed", command);
});

test("deviation 3: a shell write to the records -> denied in every session, reads pass", () => {
  const w = workspace();
  const h = hosts(w);
  mkdirSync(join(w.root, ".agents/gates"), { recursive: true });
  writeFileSync(join(w.root, ".agents/gates/EDT-06.json"), "{}");
  h.start("claude", "free", "engineer");
  const run = (command: string) => reason(h.shell("claude", "free", command));
  for (const command of [
    "echo {} > .agents/gates/EDT-06.json", "cd .agents/gates && rm *.json", "rm -rf .agents", "rm -rf .agents/g*", "mv .agents old", "mv /tmp/x.json .agents/gates/EDT-06.json", "cp -R /tmp/gates .agents/",
    "sed -i '' s/a/b/ .agents/gates/EDT-06.json", "node fix.mjs .agents/gates/EDT-06.json", "vim .agents/gates/EDT-06.json", "jq . x | sponge .agents/gates/EDT-06.json", "git clean -fdx", "find .agents -type f -delete",
    "python3 - <<'EOF'\nopen('.agents/gates/EDT-06.json','w').write('{}')\nEOF"
  ]) assert.match(run(command), /only the engine writes there/, command);
  for (const command of [
    "cat .agents/gates/EDT-06.json | jq .gate", "cp .agents/gates/EDT-06.json /tmp/", "ls -la .agents/gates", "rm *.tmp", "rm -f *", "rm -rf node_modules", "git clean -fd", "git commit -m 'close .agents/gates'",
    "python3 - <<'EOF'\np=\"docs/a.md\"; open(p,\"w\").write(\"the folder .agents/gates is closed\")\nEOF", "python3 -c 'print(open(\".agents/gates/EDT-06.json\").read())'", "echo x > .agents/notes.md"
  ]) assert.equal(run(command), "allowed", command);
  assert.deepEqual(h.errors, []);
});

test("AC3: every host's shell, with its own folder field, and Cursor's second shell hook", async () => {
  const t = await task();
  await t.submit();
  for (const host of HOSTS) {
    t.h.start(host, "d", "engineer");
    t.h.store(host).patch("d", "gates", "gateTask", "EDT-06");
    assert.match(reason(t.h.shell(host, "d", "echo x > a.ts", "repos/app")), /repos\/app\/a\.ts belongs to EDT-06/, host);
    assert.equal(reason(t.h.shell(host, "d", "echo x > a.ts", "docs")), "allowed", host);
  }
  assert.match(reason(t.h.cursorShell("d", "rm a.ts", join(t.w.root, "repos/app"))), /waits for the verdict/);
});

test("AC3: a held session changes no file of the workspace by shell, but reads and works outside", async () => {
  const t = await task();
  writeFileSync(t.w.file("EDT-06"), "{");
  const run = (command: string) => reason(t.h.shell("claude", "dev", command));
  assert.match(run("echo x > docs/a.md"), /No file is written until that is clear/);
  for (const command of ["cat docs/plan.md", "echo x > /tmp/a.md", "git -C repos/app status"]) assert.equal(run(command), "allowed", command);
});

test("AC3: forms of review 1 (F1-F6, F10) are seen in a task repo", async () => {
  const t = await task();
  await t.submit();
  mkdirSync(join(t.w.root, "backup/app"), { recursive: true });
  symlinkSync("/tmp", join(t.w.root, "repos/app/out"));
  const run = (command: string) => reason(t.h.shell("claude", "dev", command));
  for (const command of [
    "(cd docs && ls); rm repos/app/a.ts", "D=$(cd docs && pwd); echo x > repos/app/a.ts", "echo \"$(cd docs; ls)\" > repos/app/a.ts", "(cd repos/app && rm a.ts)", "echo $(rm repos/app/a.ts)", "cat <(rm repos/app/a.ts)",
    "sed -i '' -e's/a/b/' repos/app/a.ts", "sed -ni.bak --expression=s/a/b/ repos/app/a.ts", "perl -i.bak -pe 's/a/b/' repos/app/a.ts",
    "node fix.mjs -m update repos/app/a.ts", "cd repos/app && node fix.mjs src", "cd repos/app && node fix.mjs .", "python3 - repos/app/a.ts <<'EOF'\nimport sys\nopen(sys.argv[1],'w').write('x')\nEOF",
    "node -e 'require(\"fs\").writeFileSync(process.argv[1],\"\")' repos/app/a.ts",
    "git -C repos/app cherry-pick -n HEAD~2", "git -C repos/app merge --abort", "git -C repos/app stash pop", "cp -R backup/. repos/", "rm repos/app/out", "rm -rf repos/app",
    "find repos/app -name '*.ts' -exec sed -i '' 's/a/b/' {} +", "find repos/app -exec cp /tmp/a {} \\;", "rm -rf **/src"
  ]) assert.match(run(command), /waits for the verdict/, command);
  for (const command of [
    "(cd repos/app && npm test); echo x > docs/a.md", "git -C repos/app clean -nd", "git -C repos/app apply --check x.patch", "tee /tmp/copy < repos/app/a.ts", "cat < repos/app/a.ts > /tmp/a", "node --check repos/app/a.ts",
    "find repos/app -name '*.ts' -exec sed -n 1p {} +", "find repos/app -name '*.ts' -exec node --check {} +", "find repos/app -name '*.ts' -exec cp {} /tmp/ \\;", "cp -R docs/. repos/", "echo \"a (b) c\" > docs/a.md", "echo $((1 + 2)) > docs/a.md"
  ]) assert.equal(run(command), "allowed", command);
});

test("AC3: a move out of the task named by a glob -> denied (review 1 F9, review 2 F19)", async () => {
  const t = await task();
  gitInit(join(t.w.root, "repos/other"));
  for (const path of ["repos/app/a.ts", "repos/other/b.ts"]) writeFileSync(join(t.w.root, path), "");
  for (const command of ["mv repos/*/a.ts repos/other/", "mv repos/oth*/b.ts repos/app/"]) assert.match(reason(t.h.shell("claude", "dev", command)), /only one of them belongs to EDT-06/, command);
  assert.equal(reason(t.h.shell("claude", "dev", "mv repos/app/src/*.ts repos/lib/")), "allowed");
});

test("deviation 3: the forms of review 1 on the records, in a free session (F1-F4, F6-F8, F11, F12)", () => {
  const w = workspace();
  const h = hosts(w);
  for (const dir of [".agents/gates", "backup/gates", "old/.agents/gates", "plain/skills"]) mkdirSync(join(w.root, dir), { recursive: true });
  writeFileSync(join(w.root, ".agents/gates/A.json"), "{}");
  h.start("claude", "free", "engineer");
  const run = (command: string) => reason(h.shell("claude", "free", command));
  for (const command of [
    "(cd docs && ls); echo x > .agents/gates/A.json", "sed -i '' -e's/a/b/' .agents/gates/A.json", "node fix.mjs -m update .agents/gates/A.json", "node -e 'require(\"fs\").writeFileSync(process.argv[1],\"\")' .agents/gates/A.json",
    "cp -R backup/. .agents/", "cp -R backup/ .agents", "cp -R backup/* .agents/", "cp -R old/.agents .", "rsync -a backup/ .agents/", "cp -R backup/gates .agents", "find .agents -name '*.json' -exec sed -i '' s/a/b/ {} +", "rm -rf .agents/**/A.json"
  ]) assert.match(run(command), /only the engine writes there/, command);
  for (const command of [
    "find . -name '*.ts' -exec sed -n '1p' {} +", "find . -name '*.ts' -exec node --check {} +", "find . -name '*.ts' -exec npx prettier --check {} +", "tee /tmp/copy < .agents/gates/A.json", "rm -rf **/node_modules", "cp -R plain/. .agents/", "cp -R docs/. .",
    "cd docs && node ../scripts/build.mjs ."
  ]) assert.equal(run(command), "allowed", command);
  const notebook = (path: string) => reason(h.tool("claude", "free", "NotebookEdit", { notebook_path: join(w.root, path) }));
  assert.match(notebook(".agents/gates/x.ipynb"), /only the engine writes there/);
  assert.equal(notebook("docs/x.ipynb"), "allowed");
  assert.deepEqual(h.errors, []);
});
