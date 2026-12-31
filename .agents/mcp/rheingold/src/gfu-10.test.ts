/*
 * ---metadata---
 * type: test
 * @description: GFU-10: code and names a command is handed are judged as the plain command they come to: by a pipe or <(...) (AC1), as names for xargs (AC2), behind a launcher or under another name of an interpreter (AC3), in the code of a shell for the profile lock (AC4). What only reads passes as before. Text on fixture paths only, nothing is run.
 * @layer: test
 * @depends: features/content-band/index.ts, features/gates/logic/shell-writes.ts, features/profile-lock/logic/shell.ts, features/spawn/index.ts, kernel/index.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GFU-10)
 */
import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import { checkBandCommand } from "./features/content-band/index.ts";
import { shellChanges } from "./features/gates/logic/shell-writes.ts";
import { checkProfileCommand } from "./features/profile-lock/logic/shell.ts";
import { routeShellVerdict } from "./features/spawn/index.ts";
import { followed, type Paths, type Verdict } from "./kernel/index.ts";

const paths = { root: "/w", home: "/home/k", resolve: (...parts: string[]) => posix.resolve(...parts), isAbsolute: posix.isAbsolute } as unknown as Paths;
const place = (file: string) => ({ paths, folders: ["/w"], files: () => [file] });
const passes = (verdict: Verdict) => verdict.allow;
const lock = (command: string) => passes(checkProfileCommand(paths, { dir: "k/prof", userName: "Kim" }, command, "/w"));
const band = (command: string) => passes(checkBandCommand(/\d{4}-\d{2}\.md/i, command, place("/w/c/2026-12.md")));
const route = (command: string) => passes(routeShellVerdict(command, place("/w/.agents/spawn-routes.md")));
const gate = (command: string) => {
  const made = shellChanges(paths, command, "/w");
  return ![...made.write, ...made.remove, ...made.below, ...made.other, ...made.given].some((path) => path === "/w" || path.startsWith("/w/rec"));
};
const GUARDS: Array<[(command: string) => boolean, string, string]> = [[lock, "k/prof/cv.md", "k/pr*"], [band, "c/2026-12.md", "c/2026-1*"], [route, ".agents/spawn-routes.md", ".agents/spawn-r*"], [gate, "rec/A.json", "rec/*"]];
/** @ is the file of a guard, @G a glob that takes it, @D its folder, @N its name. */
const ask = (line: string, passed: boolean, guards = GUARDS) => {
  for (const [guard, file, glob] of guards) {
    const typed = line.replaceAll("@G", glob).replaceAll("@D", posix.dirname(file)).replaceAll("@N", posix.basename(file)).replaceAll("@", file);
    assert.equal(guard(typed), passed, typed);
  }
};
const refused = (lines: string[], guards = GUARDS) => lines.forEach((line) => ask(line, false, guards));
const allowed = (lines: string[], guards = GUARDS) => lines.forEach((line) => ask(line, true, guards));
const PY = `open("@","w").write("x")`;

test("AC1: code from a pipe or <(...) is the code of the shell or interpreter that reads it", () => {
  assert.ok(followed("echo 'rm a' | sh").includes("echo 'rm a' | 'sh' '-c' 'rm a';  sh"));
  refused(["echo 'rm @' | sh", "echo 'rm @G' | sh", "printf 'rm %s\\n' @ | zsh -s", "cat <<'E' | bash\nrm @\nE", "cat <<'E' | tee x | sh\nrm @\nE", "(echo x; echo 'rm @') |& sh", "{ echo 'rm @'; echo x; } | (sh)", "cd @D; echo 'rm @N' | sh; cd /", "x=$(echo 'rm @' | sh)", "`echo 'rm @' | sh`", "X='rm @'; echo \"$X\" | sh"]);
  refused(["sh <(echo 'rm @')", "sh < <(echo 'rm @')", ". <(echo 'rm @G')", "source /dev/stdin <<< 'rm @'", "echo 'rm @' | tee >(sh)", "sh <<< 'rm @G'", "sh <<'E'\nrm @G\nE", "cp <(echo x) @", "tee >(cat) @"]);
  refused([`echo '${PY}' | python3`, `cat <<'E' | python3 -\n${PY}\nE`, `python3 <(echo '${PY}')`, `echo 'fs.rmSync("@")' | node`]);
  allowed(["cat @ | python3 -c 'print(1)'", "cat @ | python3 -m json.tool", "diff <(cat @) <(cat y)", "echo 'ls' | sh; cat @", "cat @ | head | grep x", "git log | grep @"]);
  allowed([`echo 'print(open("@").read())' | python3`], [GUARDS[3]]);
});

test("AC2: names from a pipe are the arguments of the command behind xargs", () => {
  refused(["echo @ | xargs rm", "echo @G | xargs rm", "ls @ | xargs -n 1 rm", "echo @ | xargs -I{} rm {}", "echo @ | xargs -I % sh -c 'rm %'", "find @D -name '@N' | xargs rm", "xargs rm <<< @", "xargs rm < <(echo @)", "echo @ | nice xargs rm", "echo @ | xargs nice rm"]);
  allowed(["ls @ | xargs wc -l", "ls @ | xargs -I{} cat {}", "find . -name '*.log' | xargs rm"]);
});

test("AC3: a launcher or another name hides no interpreter", () => {
  const code = [`uv run python -c '${PY}'`, `uv run --python 3.13 python <<'E'\n${PY}\nE`, `uv run - <<'E'\n${PY}\nE`, `echo '${PY}' | uv run -`, `nice python3 -c '${PY}'`, `timeout 5 python3 -c '${PY}'`, `poetry run python -c '${PY}'`, `npx -y tsx -e 'fs.rmSync("@")'`, "npx -c 'rm @'", "env -S 'rm @'", "nice sh -c 'rm @G'"];
  refused([...code, `pythonw -c '${PY}'`, `pypy3 -c '${PY}'`, `Python -c '${PY}'`, `python3.13t - <<'E'\n${PY}\nE`, `python3 -c'${PY}'`, `node --eval='fs.rmSync("@")'`, "fish -c 'rm @'", `python3 -c 'import os; os.remove("@")'`]);
  allowed(["uv run python -m pytest", "uv pip list", "nice ls", "timeout 5 grep -c python3 x.md"]);
});

test("AC1, AC2, AC3: the same written in other ways (review 1, CR-1 to CR-6)", () => {
  refused(["env -S\"rm @\"", "env -iS 'rm @'", "env -i -S 'rm @'", "env X=1 -S 'rm @'", "env --split-string='cd @D; rm @N'", "npx --call='cd @D; rm @N'", "npm exec --call='rm @'"]);
  refused(["echo 'rm @' | sh>/dev/null", "echo 'rm @' | bash>x.log 2>&1", "echo @ | xargs>/dev/null rm", "echo 'rm @' | $SHELL", "echo 'rm @' | \"${SHELL}\" -s", "$SHELL -c 'rm @'", "sh 0< <(echo 'rm @')", "sh 0<<< 'rm @'"]);
  refused(["grep -l x @ | xargs rm", "rg -l x @G | xargs rm", "stat -f %N @ | xargs rm", "wc -l @ | xargs rm", "git ls-files @ | xargs rm", "git diff --name-only -- @ | xargs rm"]);
  refused([`echo 'Deno.removeSync("@"); fs.rmSync("@")' | deno run -A -`, `echo 'fs.rmSync("@")' | bun run -`]);
  allowed(["cat @ | xargs rm", "grep x @ | xargs mkdir"], [GUARDS[1], GUARDS[3]]);
  allowed(["grep -n x @ | xargs echo", "grep -l x @ | xargs cat", "env -i ls", "npx --yes prettier --check x.md"]);
});

test("AC1, AC2: names from grep -l, a name in pieces, deno with values (review 2)", () => {
  refused(["rm $(grep -l x @)", "for f in $(rg -l x @); do rm $f; done", "echo 'rm @' | 's'h", "echo 'rm @' | s\\h", `echo 'fs.rmSync("@")' | deno run --ext ts -`]);
  allowed(["cat $(grep -l x @)", "echo $(grep -c x @)"], [GUARDS[1], GUARDS[3]]);
});

test("AC4: the profile lock reads the code a shell is given", () => {
  refused(["sh -c 'rm -rf k'", "bash -c 'cd k && rm -rf pr*'", "eval 'rm -rf k'", "nice rm -rf k", "timeout 5 rm -rf k", "echo 'rm -rf k' | sh"], [GUARDS[0]]);
  allowed(["sh -c 'ls k'", "sh -c 'rm -rf dist'", "echo 'rm -rf k' > note.txt"], [GUARDS[0]]);
});

test("AC5: what is handed on many times is judged in time", () => {
  const lines = [`${"echo x | ".repeat(5000)}sh`, `${"{ echo x; } | ".repeat(3000)}sh`, `echo ${"a ".repeat(20000)}| xargs -I{} echo {}`, `${"sh <(".repeat(2000)}echo x${")".repeat(2000)}`, `${"echo 'ls' | sh; ".repeat(3000)}`];
  for (const line of lines) for (const [guard, file] of GUARDS) {
    const start = performance.now();
    assert.equal(guard(`rm ${file}; ${line}`), false);
    assert.ok(performance.now() - start < 8000, line.slice(0, 40));
  }
});
