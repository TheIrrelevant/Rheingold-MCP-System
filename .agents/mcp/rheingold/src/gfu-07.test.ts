/*
 * ---metadata---
 * type: test
 * @description: GFU-07: the tokenizer keeps every command whatever stands before it (AC1), so the profile lock, the content band, the route table rule (AC2) and the gate engine (AC3) refuse a write there; names with brackets and comments of awk (AC4), an at sign and a counted field (AC5). Fixture paths only.
 * @layer: test
 * @depends: kernel/index.ts, features/profile-lock/logic/shell.ts, features/content-band/index.ts, features/spawn/index.ts, features/gates/logic/shell-writes.ts, testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-07)
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { checkBandCommand } from "./features/content-band/index.ts";
import { checkProfileCommand } from "./features/profile-lock/logic/shell.ts";
import { routeShellVerdict } from "./features/spawn/index.ts";
import { readingCall, shellSegments, type Paths, type Verdict } from "./kernel/index.ts";
import { hosts } from "./testkit/gate-hosts.test.ts";
import { workspace } from "./testkit/gate-tasks.test.ts";

const reason = (verdict: Verdict) => (verdict.allow ? "allowed" : verdict.reason ?? "");
const FILE = "knowledge/profile/cv.md";
const paths = { root: "/w", home: "/home/k", resolve: (...parts: string[]) => posix.resolve(...parts), isAbsolute: posix.isAbsolute } as unknown as Paths;
const lock = (command: string) => reason(checkProfileCommand(paths, { dir: "knowledge/profile", userName: "Kim" }, command, "/w"));
const band = (command: string) => reason(checkBandCommand(/\d{4}-\d{2}\.md/i, command));
const route = (command: string) => reason(routeShellVerdict(command));

/** What stood before a command and hid it, or could. */
const BEFORE = [
  'echo "$(date)"; ', 'echo "$(echo ")")"; ', "echo \"$(echo '(')\"; ", 'echo "$(echo \\))"; ', "echo $'it\\'s'; ", 'echo $\'"\'; ', 'echo "a <<EOF"\n', "ls # <<EOF\n", "ls # it's\n", 'echo "$((1 + 2))"; ', "echo $((1 << 2))\n", "((x << 2))\n",
  'echo "${X:-"a b"}"; ', "echo \"${X:-\"'\"}\"; ", 'echo "`echo "x"`"; ', "echo `echo 'x'`; ", 'echo "$(case x in x) echo y;; esac)"; ', "echo \"$(cat <<'E'\nit's ) \"\nE\n)\"; ", "cat <<'A B'\n'\nA B\n", "cat <<-E\n\tit's\n\tE\n", "cat <<E <<F\n'\nE\n\"\nF\n", 'echo $"a"; ', "x=$(date) ", "cat <&- ; ", "echo ${X:-$'it\\'s'}; ", "echo ${X:-$'}'}; ", "cat <<EO\nx\nE\\\nO\n", "cat <<E'O'\nit's\nEO\n", "cat <<\"E\"O\n'\nEO\n", "cat <<\\E\n'\nE\n", "cat <<< $'it\\'s'; ", "cat <<< \"${X:-\"'\"}\"; ", 'cat <<< "$((1 + 2))"\n'
];

test("AC1: every command is a segment", () => {
  const removes = (command: string) => shellSegments(command).some(({ words }) => words.at(-2) === "rm" && words.at(-1) === "b");
  for (const before of BEFORE) assert.ok(removes(`${before}rm b`), before);
  for (const command of ['echo "$(rm b)"', "echo $(rm b)", 'echo "`rm b`"', 'echo "a $(echo "$(rm b)") c"', "cat <<E\n$(rm b)\nE", "cat <<E\n`rm b`\nE", 'echo "${X:-$(rm b)}"', "case x in x) rm b;; esac", 'echo "$(case x in x) rm b;; esac)"', "echo 'a\nrm b", 'echo "a\nrm b', "cat <<E\nrm b"]) assert.ok(removes(command), command);
  for (const command of ['echo "rm b"', "echo 'rm b'", "echo $'rm b'", "ls # rm b", "cat <<'E'\nrm b\nE", "cat <<E\nrm b\nE", "cat <<'E'\n$(rm b)\nE", "cat <<E'O'\nrm b\nEO", "cat <<\"E\"O\n$(rm b)\nEO", "cat <<\\EO\n$(rm b)\nEO", "cat <<EO\nx\\\nEO\nrm b\nEO", 'echo "\\$(rm b)"', 'echo "${X:-rm b}"']) assert.ok(!removes(command), command);
});

test("AC1: every command is a segment, its words stay whole", () => {
  assert.deepEqual(shellSegments("rm $(echo -f) b"), [{ words: ["echo", "-f"], redirects: [] }, { words: ["rm", "", "b"], redirects: [] }]);
  // Two heredocs with a command between them: the first ends at a line joined from two (review 1 CR-2).
  assert.deepEqual(shellSegments("cat <<EOF\nEO\\\nF\nrm b\n: <<EOF\nEOF").map(({ words }) => words[0]), ["cat", "rm", ":"]);
  assert.deepEqual(shellSegments("echo $'a\\x2fb\\tc' >! d"), [{ words: ["echo", "a/b\tc"], redirects: ["d"] }]);
  assert.deepEqual(shellSegments("cat <<E | wc > c\nx\nE\nls"), [{ words: ["cat", "<heredoc:x>"], redirects: [] }, { words: ["wc"], redirects: ["c"] }, { words: ["ls"], redirects: [] }]);
});

test("AC2: the three guards see the command", () => {
  for (const before of BEFORE) {
    assert.match(lock(`${before}rm ${FILE}`), /^Profile lock: "rm"/, before);
    assert.match(band(`${before}rm content/2026-11/2026-11.md`), /^Content band: "rm"/, before);
    assert.match(route(`${before}rm .agents/spawn-routes.md`), /^Route table: "rm"/, before);
    for (const [ask, file] of [[lock, FILE], [band, "content/2026-11/2026-11.md"], [route, ".agents/spawn-routes.md"]] as const) assert.equal(ask(`${before}cat ${file}`), "allowed", before);
  }
  for (const command of [`echo "$(cat ${FILE})"; ls`, `git commit -m "$(cat <<'E'\nit's in ${FILE}\nE\n)"`]) assert.equal(lock(command), "allowed", command);
});

test("AC3: the gate rule after a quoted string", () => {
  const w = workspace();
  const h = hosts(w);
  mkdirSync(join(w.root, ".agents/gates"), { recursive: true });
  writeFileSync(join(w.root, ".agents/gates/A.json"), "{}");
  h.start("claude", "free", "engineer");
  const run = (command: string) => reason(h.shell("claude", "free", command));
  for (const before of BEFORE) {
    assert.match(run(`${before}rm .agents/gates/A.json`), /^Gates: .*only the engine writes there/, before);
    assert.equal(run(`${before}cat .agents/gates/A.json`), "allowed", before);
  }
  assert.match(run("cat <<E\n`rm .agents/gates/A.json`\nE"), /^Gates: /);
  assert.deepEqual(h.errors, []);
});

test("AC4: names with brackets and comments of awk", () => {
  for (const command of ["sed -n 'w profile/[id].md' x", "awk '{print > \"profile/[id].md\"}' x", "awk '# note \\\n{print > \"profile/cv.md\"}' x"]) assert.match(lock(`cd knowledge && ${command}`), /^Profile lock: /, command);
  assert.equal(lock(`awk '# note \\\n{print $1}' ${FILE}`), "allowed");
  assert.deepEqual(readingCall("awk", ["{print 1, \\\n2 > \"b\"}", "a"]).any, ["program"]);
});

test("AC5: an at sign and a counted field", () => {
  for (const [name, ...args] of [["awk", "-F", "@", "{print $2}", "a"], ["awk", "-F@", "{print $2}", "a"], ["awk", "{print $2}", "a@b.txt"], ["uniq", "-f", "1", "1"]]) {
    const { files, any } = readingCall(name, args);
    assert.deepEqual({ files, any }, { files: [], any: [] }, args.join(" "));
  }
  for (const args of [['@include "x"', "a"], ["-e1", '@load "x"', "a"]]) assert.deepEqual(readingCall("awk", args).any, ["program"], args.join(" "));
  assert.deepEqual(readingCall("uniq", ["-f", "1", "1", "b"]).files, ["b"]);
});
