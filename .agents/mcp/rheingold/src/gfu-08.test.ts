/*
 * ---metadata---
 * type: test
 * @description: GFU-08: the profile lock, the content band, the route table rule and the gate engine follow a guarded path through signs split over two lines (AC1), the output file of time (AC2), a variable (AC3) and a printed name (AC4); the gate engine finds the code of a shell wherever its -c stands (AC5). Fixture paths only, every command is judged as text.
 * @layer: test
 * @depends: kernel/index.ts, features/profile-lock/logic/shell.ts, features/content-band/index.ts, features/spawn/index.ts, testkit/gate-hosts.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-08)
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { after, before, test } from "node:test";
import { checkBandCommand } from "./features/content-band/index.ts";
import { checkProfileCommand } from "./features/profile-lock/logic/shell.ts";
import { routeShellVerdict } from "./features/spawn/index.ts";
import { followed, type Paths, type Verdict } from "./kernel/index.ts";
import { hosts } from "./testkit/gate-hosts.test.ts";
import { workspace } from "./testkit/gate-tasks.test.ts";

const paths = { root: "/w", home: "/home/k", resolve: (...parts: string[]) => posix.resolve(...parts), isAbsolute: posix.isAbsolute } as unknown as Paths;
const reason = (verdict: Verdict) => (verdict.allow ? "allowed" : verdict.reason ?? "");
interface Guard {
  name: string;
  dir: string;
  file: string;
  ask: (command: string) => string;
  refusal: RegExp;
}
/** The folder of the profile has a space in its name, as the real one. */
const GUARDS: Guard[] = [
  { name: "lock", dir: "my docs/profile", file: "cv.md", refusal: /^Profile lock: /, ask: (command) => reason(checkProfileCommand(paths, { dir: "my docs/profile", userName: "Kim" }, command, "/w")) },
  { name: "band", dir: "content/2026-11", file: "2026-11.md", refusal: /^Content band: /, ask: (command) => reason(checkBandCommand(/\d{4}-\d{2}\.md/i, command)) },
  { name: "route", dir: ".agents", file: "spawn-routes.md", refusal: /^Route table: /, ask: (command) => reason(routeShellVerdict(command)) }
];
const ALL = ["lock", "band", "route", "gate"];
let errors: unknown[] = [];

before(() => {
  const w = workspace();
  const h = hosts(w);
  mkdirSync(join(w.root, ".agents/gates"), { recursive: true });
  writeFileSync(join(w.root, ".agents/gates/A.json"), "{}");
  h.start("claude", "free", "engineer");
  errors = h.errors;
  GUARDS.push({ name: "gate", dir: ".agents/gates", file: "A.json", refusal: /^Gates: .*only the engine writes there/, ask: (command) => reason(h.shell("claude", "free", command)) });
});
after(() => assert.deepEqual(errors, []));

/** `@D` is the guarded folder, `@N` the name of the file in it, `@` both. */
const typed = (form: string, { dir, file }: Guard) => form.replaceAll("@D", dir).replaceAll("@N", file).replaceAll("@", `${dir}/${file}`);
const each = (forms: string[], names: string[], check: (said: string, guard: Guard, form: string) => void) => {
  for (const guard of GUARDS.filter(({ name }) => names.includes(name))) for (const form of forms) check(guard.ask(typed(form, guard)), guard, form);
};
const refused = (forms: string[], names = ALL) => each(forms, names, (said, guard, form) => assert.match(said, guard.refusal, `${guard.name}: ${form}`));
const allowed = (forms: string[], names = ALL) => each(forms, names, (said, guard, form) => assert.equal(said, "allowed", `${guard.name}: ${form}`));

test("AC1: a sign split over two lines", () => {
  refused([
    "cat <<EO\\\nF\n$(rm '@')\nEOF", "cat <<\\\nEOF\n$(rm '@')\nEOF", "cat <<EOF\n$(rm \\\n'@')\nEOF", "rm \"$\\\n(echo '@')\"", "F='@'; rm \"$\\\nF\"", "FILE='@'; rm \"$FI\\\nLE\"", "F='@'; cat <<E\n$(rm \\\n\"$F\")\nE"
  ]);
  allowed(["cat <<'A\\'\nrm @\nA\\\n", "cat <<EO\\\nF\nrm @\nEOF", "cat <<\"EO\\\nF\"\n$(rm @)\nEOF", "cat <<$'E\\'F'\nrm @\nE'F\n"]);
});

test("AC2: the output file of time", () => {
  refused([
    "/usr/bin/time -o '@' ls", "time -a -o '@' ls", "time -ao '@' ls", "time -o'@' ls", "sudo time --output='@' ls", "time --output '@' ls", "time -f %e -o '@' ls", "if true; then time -o '@' ls; fi", "time -o /tmp/t rm '@'", "time -p rm '@'", "F='@'; time -o \"$F\" ls"
  ]);
  allowed(["time -o /tmp/t cat '@'", "/usr/bin/time -a -o /tmp/t cat '@'", "time -p cat '@'", "time -f -o cat '@'"]);
  allowed(["echo time -o '@' ls"], ["lock", "band", "gate"]);
});

test("AC3: a variable is its value", () => {
  refused([
    "F='@'; cp x \"$F\"", "F='@'; echo x > \"$F\"", "F='@'; rm $F", "F='@'; rm ${F}", "D='@D'; rm \"$D/@N\"", "export F='@'; tee ${F}", "local F='@'; rm \"$F\"", "declare -x F='@'; rm \"$F\"", "readonly F='@'; rm \"$F\"", "typeset F='@'; rm \"$F\"",
    "for f in '@'; do echo x > \"$f\"; done", "for f in a '@' b; do rm \"$f\"; done", "for a b in x '@'; do rm \"$b\"; done", "select f in '@'; do rm \"$f\"; done",
    "A='@'; B=$A; rm \"$B\"", "A='@D'; B='@N'; F=\"$A/$B\"; rm \"$F\"", "F=/tmp/a; F='@'; rm \"$F\"", "A=/tmp; A='@D'; B=x; B='@N'; rm \"$A/$B\"",
    "F='@'; echo \"$(rm \"$F\")\"", "F='@'; echo `rm \"$F\" # note`", "F='@'; cat <<E\n$(rm \"$F\")\nE", "F='@'; echo $(($(rm \"$F\"; echo 1) + 1))", "F='@'; echo \"${X:-$(rm \"$F\")}\"",
    "F='@' bash -c 'rm \"$F\"'", "export F='@'; sh -c 'echo x > \"$F\"'", "F='@'; bash -c \"rm '$F'\""
  ]);
  allowed(["F='@'; cat \"$F\"", "F='@'; cat $F > /tmp/x", "F=/tmp/a; echo x > \"$F\"", "D='@D'; ls \"$D\""]);
});

test("AC3: every value counts, also of many", () => {
  const names = Array.from({ length: 200 }, (_, i) => `f${i}`);
  refused([`for f in ${names.join(" ")} '@'; do rm "$f"; done`]);
  const some = names.slice(0, 40);
  assert.ok(followed(`${some.map((name) => `${name}=a; ${name}=b`).join("; ")}; echo ${some.map((name) => `$${name}`).join(" ")}`)!.length < 20, "not every combination of too many values");
  assert.deepEqual(followed("ls a; echo b"), ["ls a; echo b"]);
  assert.equal(followed("F=a; rm \"$F\"")![0], "F=a; rm \"$F\"", "the line as it is typed comes first");
});

test("AC3: a chain of any length (review 1, CR-1)", () => {
  const chain = (links: number, value: (name: string) => string) => `V0='@'; ${Array.from({ length: links }, (_, i) => `V${i + 1}=${value(`V${i}`)}`).join("; ")}`;
  for (const links of [4, 5, 8, 30]) refused([`${chain(links, (name) => `$${name}`)}; rm "$V${links}"`, `${chain(links, (name) => `$(echo "$${name}")`)}; echo x > "$V${links}"`]);
  refused(["P=/w; P=.; P='@D'; P=$P/x; P='@D'; P=$P/@N; rm \"$P\"", "f() { rm \"$C\"; }; C=$B; B=$A; A='@'; C=$B; B=$A; C=$B; f"]);
  allowed([`${chain(8, (name) => `$${name}`)}; cat "$V8"`]);
  // Values with others in them, lists, a command that is a variable.
  refused(["L=; L=\"$L a\"; L=\"$L '@'\"; for f in '@' $L; do rm \"$f\"; done", "P=echo; F=$($P '@'); rm \"$F\"", "D=@D; export PATH=/opt/bin:$PATH; rm \"$D/@N\""], ["band", "route", "gate"]);
  const everyday = "export PATH=/opt/node/bin:$PATH && for d in apps/a apps/b packages/c; do r=$(npx tsc -p $d/tsconfig.json 2>&1 | tail -2); out=\"$out $d\"; echo \"$d: ${r:-ok} $(npx vitest run $d | head -3)\"; done; echo \"$out\"";
  allowed([everyday]);
  assert.ok(followed(everyday)!.length < 30, "a value that adds to itself does not grow");
});

test("AC3: a value of any length (review 2, CR-3)", () => {
  const list = Array.from({ length: 200 }, (_, i) => `docs/some/longer/folder/file-${i}.md`).join(" ");
  assert.ok(list.length > 4096);
  // In the shell a path with a space is no word of a list; zsh does not split at all.
  refused([`L='${list} @'; rm $L`, `L='${list} @'; for f in $L; do rm "$f"; done`, `L='${list} @'; echo x | tee $L`], ["band", "route", "gate"]);
  refused([`D='${"x/../".repeat(1000)}'; F="\${D}@"; echo x > "$F"`]);
  allowed([`L='${list} @'; cat $L`, `L='${list}'; rm $L`], ["band", "route", "gate"]);
  const doubled = (times: number) => `V0='a @'; ${Array.from({ length: times }, (_, i) => `V${i + 1}="$V${i} $V${i}"`).join("; ")}; rm $V${times}`;
  refused([doubled(9), doubled(40)], ["band", "route", "gate"]);
});

test("a line that is too much to follow is refused in time (review 1, CR-2)", () => {
  const nested = (deep: number, inner: string) => `${"$(echo ".repeat(deep)}${inner}${")".repeat(deep)}`;
  const names = ["A", "B", "C", "D", "E", "G"];
  const wide = `${names.map((name) => `${name}=1; ${name}=2`).join("; ")}; echo ${Array.from({ length: 8 }, () => nested(8, names.map((name) => `$${name}`).join(" "))).join(" ")}`;
  // Review 3, CR-5: a value far longer than the line, taken apart at every use.
  const grown = `V0='a b'; ${Array.from({ length: 16 }, (_, i) => `V${i + 1}="$V${i} $V${i}"`).join("; ")}`;
  // Review 4, CR-6: a shell in a shell, each with its own values. CR-7: very many substitutions, heredocs and variables.
  const two = (all: string) => [...all].map((name) => `${name}=1; ${name}=2`).join("; ");
  const escaped = (text: string) => text.replace(/[\\"$]/g, "\\$&");
  // The outer values stand in the innermost code, so it is another one for each of their combinations.
  const code = (n: number) => `${two("abcdeg")}; bash -c "echo ${n}$a$b$c$d$e$g; ${escaped(`${two("XYZUVW")}; echo $X$Y$Z$U$V$W`)}"`;
  const shells = `${two("ABCDEG")}; ${[1, 2].map((n) => `bash -c "${escaped(code(n)).replace("echo ", "echo $A$B$C$D$E$G ")}"`).join("; ")}`;
  const long = [`echo ${"`echo x` ".repeat(20000)}`, "cat <<E\nx\nE\n".repeat(30000), `${Array.from({ length: 20000 }, (_, i) => `V${i}=1`).join(" ")} echo $V1`, `${Array.from({ length: 5000 }, (_, i) => `V${5000 - i}=$V${4999 - i}`).join("; ")}; echo $V9`, `echo $V ${"time ".repeat(40000)}`, `${"A=1 time ".repeat(20000)}ls`, `x; ${"( a ".repeat(20000)}`];
  const lines = [shells, ...long, `${grown}; echo ${"$V16 ".repeat(400)}`, `${grown}; rm $V14; bash -c 'rm $V14'`, wide, `echo ${nested(1000, "x")}`, `echo ${nested(20000, "x")}`, `for f in ${Array.from({ length: 5000 }, (_, i) => `docs/f${i}`).join(" ")}; do cat "$f"; done`];
  for (const line of lines) {
    const from = performance.now();
    refused([`rm '@'; ${line}`, `${line}; rm '@'`]);
    assert.ok(performance.now() - from < 8000, `${line.slice(0, 40)}: eight questions in ${Math.round(performance.now() - from)} ms`);
  }
  // What follows a heredoc that never ends is its text, so only the write before it counts for every guard.
  const from = performance.now();
  refused([`rm '@'; ${"cat <<E\n".repeat(5000)}`]);
  assert.ok(performance.now() - from < 4000, `heredocs that never end: ${Math.round(performance.now() - from)} ms`);
  allowed([`${"time ".repeat(20)}ls`, `echo ${nested(20, "x")}`, `for f in ${Array.from({ length: 300 }, (_, i) => `docs/f${i}`).join(" ")}; do cat "$f"; done`]);
});

test("AC4: a printed name", () => {
  refused([
    "rm \"$(echo '@')\"", "rm \"`echo '@'`\"", "rm \"$(printf %s '@')\"", "rm \"$(printf '@')\"", "rm \"$(print '@')\"", "rm \"$(ls '@')\"", "rm \"$(realpath '@')\"", "rm \"$(readlink -f '@')\"", "rm \"$(find '@')\"", "rm \"$(find -L '@' -type f)\"", "rm \"$(find '@D' -name '@N')\"",
    "rm \"$(ls '@' | head -1)\"", "rm \"$(echo \"$(echo '@')\")\"", "rm \"$(echo '@D')/@N\"", "rm $(echo a '@')", "echo x > \"$(echo '@')\"", "F=$(echo '@'); rm \"$F\"", "F='@'; rm \"$(echo \"$F\")\"", "for f in $(ls '@'); do rm \"$f\"; done",
    // A write in a substitution that prints something itself.
    "echo \"$(echo x >> \"$(echo '@')\")\"", "echo $((1 + $(echo x > \"$(ls '@')\"; echo 1)))", "cat <<E\n$(echo x > \"$(echo \"$(echo '@')\")\")\nE"
  ]);
  allowed(["cat \"$(ls '@')\"", "echo \"$(cat '@')\" > /tmp/x", "git commit -m \"$(cat <<'E'\nsee @\nE\n)\"", "rm $(find /tmp -name '*.tmp')"]);
  // As a message that is typed.
  refused(["git commit -m \"$(echo 'fix @')\"", "git commit -m 'fix @'"], ["lock", "band", "route"]);
});

test("AC3, AC4: in the code of a shell too (review 3, CR-4)", () => {
  const codes = ["F=\"@\"; rm \"$F\"", "F=\"@\"; echo x > \"$F\"", "for f in \"@\"; do rm \"$f\"; done", "rm \"$(echo \"@\")\"", "time -o \"@\" ls"];
  refused(codes.flatMap((code) => [`bash -c '${code}'`, `bash -Ec '${code}'`, `sh -c '${code}'`, `bash <<'E'\n${code}\nE`, `echo "$(bash -c '${code}')"`]), ["gate"]);
  allowed(["bash -c 'F=\"@\"; cat \"$F\"'", "bash -c 'F=/tmp/a; echo x > \"$F\"'"], ["gate"]);
});

test("AC5: the code flag of a shell", () => {
  refused(["bash -Ec \"rm '@'\"", "bash -c -e \"rm '@'\"", "bash -ec -o pipefail \"rm '@'\"", "bash -c -- \"rm '@'\"", "zsh -fc \"rm '@'\"", "bash fix.sh -c config.json '@'"], ["gate"]);
  allowed(["bash -Ec \"cat '@'\"", "bash -c -e \"cat '@'\""], ["gate"]);
});
