/*
 * ---metadata---
 * type: test
 * @description: GFU-02: commands that only read a guarded file or only mention it are no longer refused: a path in Markdown backticks in Python code (AC1), find that prints (AC2), a loop that reads content files (AC3), git add and status on the route table (AC4); the refusals say what works instead (AC5). Every form that writes stays refused. Text on fixture paths only, nothing is run.
 * @layer: test
 * @depends: features/content-band/index.ts, features/gates/logic/shell-writes.ts, features/profile-lock/logic/shell.ts, features/spawn/index.ts, kernel/index.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-02)
 */
import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import { checkBandCommand } from "./features/content-band/index.ts";
import { shellChanges } from "./features/gates/logic/shell-writes.ts";
import { checkProfileCommand } from "./features/profile-lock/logic/shell.ts";
import { routeShellVerdict } from "./features/spawn/index.ts";
import type { Paths, Verdict } from "./kernel/index.ts";

const paths = { root: "/w", home: "/home/k", resolve: (...parts: string[]) => posix.resolve(...parts), isAbsolute: posix.isAbsolute } as unknown as Paths;
const said = (verdict: Verdict) => (verdict.allow ? "allowed" : verdict.reason ?? "");
const lock = (command: string) => said(checkProfileCommand(paths, { dir: "docs/profile", userName: "Kim" }, command, "/w"));
const band = (command: string) => said(checkBandCommand(/\d{4}-\d{2}\.md/i, command));
const route = (command: string) => said(routeShellVerdict(command));
/** What the write rule of the gate engine would see in the folder of the records. */
const gate = (command: string) => {
  const made = shellChanges(paths, command, "/w");
  return [...made.write, ...made.remove, ...made.below, ...made.other, ...made.given].some((path) => path === "/w" || path.startsWith("/w/rec")) ? "seen" : "allowed";
};
const FILE = "c/2026-12.md";
const TABLE = ".agents/spawn-routes.md";

test("AC1: a backtick in Python", () => {
  const python = (code: string) => [`python3 - <<'E'\n${code}\nE`, `python3.12 -I - <<'E'\n${code}\nE`, `cd docs && python3 - <<'E'\n${code}\nE`];
  for (const command of python("open('d.md','w').write('see `rec/A.json` here')")) assert.equal(gate(command), "allowed", command);
  for (const code of ["open('/w/rec/A.json','w')", 'open("/w/rec/A.json","w").write("see `a/b.md`")', "s='`x`'; open('/w/rec/A.json','w')"]) for (const command of python(code)) assert.equal(gate(command), "seen", command);
  // In node a backtick is a quote.
  for (const command of ["node - <<'E'\nfs.writeFileSync(`rec/A.json`, 'x')\nE", "node -e 'fs.writeFileSync(`rec/A.json`, \"x\")'"]) assert.equal(gate(command), "seen", command);
});

test("AC2: find that prints", () => {
  const prints = ["wc -l {} +", "stat -f %N {} \\;", "grep -l x {} +", "cat {} +", "head -1 {} \\;", "shasum {} +", "ls -l {} +", "du -h {} +"];
  for (const run of prints) {
    for (const command of [`find . -name '*.ts' -exec ${run}`, `find docs/profile -execdir ${run}`, `find . -exec ${run} | sort | head`]) assert.equal(lock(command), "allowed", command);
    assert.equal(band(`find ${FILE} -exec ${run}`), "allowed", run);
  }
  const writes = ["-exec rm {} +", "-exec sh -c 'cat $1' _ {} \\;", "-exec sort -o x {} \\;", "-exec sed -n 1p {} +", "-exec awk 1 {} +", "-exec tee {} \\;", "-exec /tmp/wc {} +", "-exec $P {} +", "-exec", "-exec env rm {} +", "-exec wc -l {} + -exec rm {} +", "-exec wc -l {} + -delete", "-exec wc -l {} + -fprint x", "-ok rm {} \\;"];
  for (const write of writes) {
    assert.match(lock(`find docs/profile ${write}`), /^Profile lock: /, write);
    assert.match(band(`find ${FILE} ${write}`), /^Content band: /, write);
  }
  assert.match(lock("find . -exec rm {} +"), /^Profile lock: /);
});

test("AC3: a loop that reads", () => {
  const loop = (body: string, after = "") => [`for f in ${FILE} x.md; do ${body}; done${after}`, `for f in ${FILE}\ndo\n  ${body}\ndone${after}`];
  for (const body of ["grep -c x \"$f\"", "cat $f | head -3", "echo \"== $f\"; sed -n 1,5p \"$f\"", "wc -l \"$f\" 2> /dev/null", "[ -f \"$f\" ] && ls \"$f\"", "if test -f $f; then cat $f; fi"]) for (const command of loop(body)) assert.equal(band(command), "allowed", command);
  const writes = ["rm \"$f\"", "echo x > \"$f\"", "tee \"$f\"", "python3 a.py \"$f\"", "sed -i '' s/a/b/ \"$f\"", "sort -o \"$f\" y", "cp y $f", "bash -c 'rm \"$1\"' _ $f", "ls $f | xargs rm", "echo $f | while read g; do rm $g; done", "printf -v g %s $f; rm $g", "rm \"${!f}\"", "mv x \"${f%.md}.md\"", "work $f", "cat $f > out", "git add $f"];
  for (const body of writes) for (const command of loop(body)) assert.match(band(command), /^Content band: /, command);
  for (const after of ["; rm z", " | sh", " > out", " | tee out", " | while read g; do rm $g; done"]) for (const command of loop("ls \"$f\"", after)) assert.match(band(command), /^Content band: /, command);
  assert.match(band(`for f in ${FILE}; do F+=$f; done; rm $F`), /^Content band: /);
});

test("AC4: git on the route table", () => {
  for (const command of [`git add ${TABLE}`, "git -C .agents add spawn-routes.md && git -C .agents commit -m x", `git status --short ${TABLE}`, `cd .agents && git add spawn-routes.md`]) assert.equal(route(command), "allowed", command);
  const refused = ["checkout", "restore", "rm", "mv x", "apply", "commit", "diff", "diff --output=x", "stash push", "-c core.pager=x add", "--git-dir=x add", "-C .agents checkout", "-C add rm"];
  for (const call of refused) assert.match(route(`git ${call} ${TABLE}`), /^Route table: /, call);
  for (const before of ["sudo ", "X=1 ", "env GIT_DIR=x "]) assert.match(route(`${before}git add ${TABLE}`), /^Route table: /, before);
  // Review, N1: the name git prints is not handed on.
  for (const command of [`rm $(git status --short ${TABLE})`, `cp x $(git status --short ${TABLE} | cut -c4-)`, `F=$(git status --short ${TABLE}); rm $F`, `F=\`git status ${TABLE}\`; rm $F`, `git status ${TABLE} | xargs rm`, `git add -v ${TABLE} | xargs rm`]) assert.match(route(command), /^Route table: /, command);
  assert.equal(route(`git add ${TABLE} && git commit -m "$(cat <<'E'\nswitch a route\nE\n)"`), "allowed");
  assert.match(route(`git add x > ${TABLE}`), /^Route table: a shell redirect/);
});

test("AC5: the refusal says what works", () => {
  const profile = lock("rm docs/profile/cv.md");
  assert.match(profile, /writes "profile unlock" at the start of their own message\. To read, use Read, Grep, or cat, grep, ls\. A script that only names the folder is refused too, as it could write: put such a text into its file with Edit or Write\.$/);
  const table = route(`rm ${TABLE}`);
  assert.match(table, /only through Edit \/ Write, in a turn where the user's own message names the family/);
  assert.match(table, /A script that only names the table is refused too, as it could write: put such a text into its file with Edit or Write\.$/);
});
