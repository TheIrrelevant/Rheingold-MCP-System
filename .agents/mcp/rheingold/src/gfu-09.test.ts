/*
 * ---metadata---
 * type: test
 * @description: GFU-09: a guarded file is also seen behind the redirects and loops of zsh (AC1, AC2), a brace list (AC3), a glob or a find that takes it (AC4) and another letter case (AC5); git am -n skips no hooks (AC6). What only reads, or takes other files, passes as before. Text on fixture paths only, nothing is run.
 * @layer: test
 * @depends: features/content-band/index.ts, features/gates/logic/shell-writes.ts, features/profile-lock/logic/shell.ts, features/spawn/index.ts, kernel/index.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: create (GFU-09)
 */
import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import { checkBandCommand } from "./features/content-band/index.ts";
import { shellChanges } from "./features/gates/logic/shell-writes.ts";
import { checkProfileCommand } from "./features/profile-lock/logic/shell.ts";
import { routeShellVerdict, spawnGuardRule } from "./features/spawn/index.ts";
import { gitCalls, shellSegments, type Paths, type ToolEvent, type Verdict } from "./kernel/index.ts";
import { skipsHooks } from "./kernel/git-command.ts";

const paths = { root: "/w", home: "/home/k", resolve: (...parts: string[]) => posix.resolve(...parts), isAbsolute: posix.isAbsolute } as unknown as Paths;
const said = (verdict: Verdict) => (verdict.allow ? "allowed" : verdict.reason ?? "");
const place = (file: string, cwd = "/w") => ({ paths, folders: [cwd], files: () => [file] });
const lock = (command: string) => said(checkProfileCommand(paths, { dir: "k/prof", userName: "Kim" }, command, "/w"));
const band = (command: string, cwd?: string) => said(checkBandCommand(/\d{4}-\d{2}\.md/i, command, place("/w/c/2026-12.md", cwd)));
const route = (command: string, cwd?: string) => said(routeShellVerdict(command, place("/w/.agents/spawn-routes.md", cwd)));
const gate = (command: string) => {
  const made = shellChanges(paths, command, "/w");
  return [...made.write, ...made.remove, ...made.below, ...made.other, ...made.given].some((path) => path === "/w" || path.startsWith("/w/rec")) ? "Gates: seen" : "allowed";
};
const GUARDS = [
  { ask: lock, file: "k/prof/cv.md", refusal: /^Profile lock: / },
  { ask: band, file: "c/2026-12.md", refusal: /^Content band: / },
  { ask: route, file: ".agents/spawn-routes.md", refusal: /^Route table: / },
  { ask: gate, file: "rec/A.json", refusal: /^Gates: / }
];
/** Every guard refuses the line with its own file for F, and its name for N in the folder D. */
const refused = (line: string, guards = GUARDS) => {
  for (const { ask, file, refusal } of guards) assert.match(ask(line.replaceAll("F", file).replaceAll("D", posix.dirname(file)).replaceAll("N", posix.basename(file))), refusal, `${line} ${file}`);
};

test("AC1: the redirects of zsh", () => {
  for (const sign of [">&!", ">&|", ">>&!", ">>&|", ">&", ">|", ">!", "&>|", "&>>!"]) for (const line of [`echo x ${sign} F`, `echo x ${sign}F`, `${sign} F echo x`]) refused(line);
  for (const line of ["cat F 2>&1", "cat F >&2", "cat F 2>&-", "cat F 2>&1 | head"]) for (const { ask, file } of GUARDS) assert.equal(ask(line.replaceAll("F", file)), "allowed", line);
  assert.deepEqual(shellSegments("a >&| b c"), [{ words: ["a", "c"], redirects: ["b"] }]);
});

test("AC2: the loops and patterns of zsh", () => {
  for (const line of ["for f (F) rm $f", "for f (x F) { rm $f }", "for f (F) do rm $f; done", "for f (x\nF) rm $f", "foreach f (F) rm $f; end", "select f (F) { rm $f; break }", "for f (F) echo x > $f", "for f ('F') rm $f", "{ true } always { rm F }"]) refused(line);
  refused("if [[ -f x ]] rm F");
  refused("while [[ -f x ]] rm F");
  for (const line of ["rm k/(prof|x)/cv.md", "rm (k|x)/prof/cv.md"]) assert.match(lock(line), /^Profile lock: /, line);
  for (const line of ["rm c/2026-(12|11).md", "rm c/2026-<11-12>.md", "rm c/2026-1*(.)"]) assert.match(band(line), /^Content band: /, line);
  assert.match(route("rm .agents/spawn-(routes|x).md"), /^Route table: /);
  for (const line of ["for f (c/2026-12.md) cat $f", "foreach f (c/2026-12.md) wc -l $f; end", "git log | grep -E '(^|/)c/(a|b)\\.md'", "f() { echo x; }; f"]) assert.equal(band(line), "allowed", line);
});

test("AC3: a brace list is the words it stands for", () => {
  const words = (line: string) => shellSegments(line)[0].words;
  assert.deepEqual(words("rm a{b,c{d,e}}f {1..3} {08..10} {c..a} {1..5..2}"), ["rm", "abf", "acdf", "acef", "1", "2", "3", "08", "09", "10", "c", "b", "a", "1", "3", "5"]);
  assert.deepEqual(words("x {} {a} '{a,b}' \"{a,b}\" \\{a,b} a,b {a,'b,c'} HEAD@{1}"), ["x", "{}", "{a}", "{a,b}", "{a,b}", "{a,b}", "a,b", "a", "b,c", "HEAD@{1}"]);
  for (const line of ["{rm,F}", "{rm,-f,F}", "rm {x,F}", "rm D/{N,x}", "echo x > {F,x}", "for f in {x,F}; do rm $f; done"]) refused(line);
  assert.match(lock("rm k/{prof,x}/cv.md"), /^Profile lock: /);
  assert.match(band("rm c/2026-{11..12}.md"), /^Content band: /);
  assert.match(route("rm .agents/spawn-{routes,x}.md"), /^Route table: /);
  // Too many words are anything.
  assert.deepEqual(words("rm a{1..999}b"), ["rm", "a*b"]);
  assert.ok(words(`rm ${"{a,b}".repeat(5000)}`).length <= 64);
  for (const line of ["rm k/{a,b}/cv.md", "awk '{print $1,$2}' k/prof/cv.md"]) assert.equal(lock(line), "allowed", line);
});

test("AC4: a glob that takes the file", () => {
  const writes = ["rm G", "cp x G", "echo x > G", "for f in G; do rm $f; done", "F=G; rm $F", "bash -c 'rm G'", "eval \"rm G\"", "(cd z); rm G", "cat y | tee G", "sed -i '' s/a/b/ G"];
  for (const line of writes) {
    for (const glob of ["c/2026-1*.md", "c/2026-1?.md", "c/20[2]6-12.md", "c/2026-1[[:digit:]].md", "c/2026-1[^3].md", "c/*", "./c/**", "/w/c/*.md"]) assert.match(band(line.replaceAll("G", glob)), /^Content band: /, `${line} ${glob}`);
    for (const glob of [".agents/spawn-rout*", ".agents/*.md", ".agents/*", ".agen[t]s/spawn*"]) assert.match(route(line.replaceAll("G", glob)), /^Route table: /, `${line} ${glob}`);
  }
  for (const line of ["cd .agents && rm *.md", "cd .agents; cd x; cd ..; rm *", "git -C .agents checkout spawn*", "find .agents -name 'spawn*' -delete", "find . -delete", "find .agents ! -name x -delete", "find . \\( -name x -o -name '*.md' \\) -exec rm {} +", "find . -name x -o -delete", "find . -type f -exec sh -c 'rm $0' {} \\;"]) assert.match(route(line), /^Route table: /, line);
  assert.match(route("rm *.md", "/w/.agents"), /^Route table: /);
  const reads = ["cat .agents/*.md", "for f in .agents/*.md; do head -3 $f; done", "ls .agents/* | head", "git add .agents/*.md", "find .agents -name 'spawn*'", "find . -name '*.md' -exec wc -l {} +"];
  const others = ["rm *", "rm -rf dist/*", "rm .agents/x*", "rm .agents/*/a.md", "cd .agents && cd /tmp/x && rm *.md", "cd $T && rm *", "find . -name '*.log' -delete", "find dist -delete", "find . -type d -empty -delete", "find . -name 'x*' -not -path './y/*' -delete", "find . \\( -name '*.ts' -o -name '*.css' \\) -exec sed -i '' s/a/b/ {} +", "git commit -m '* a point'"];
  for (const line of [...reads, ...others]) assert.equal(route(line), "allowed", line);
  for (const line of ["cat c/*", "for f in c/*; do cat $f; done", "rm c/2025*", "rm x/2026*"]) assert.equal(band(line), "allowed", line);
});

test("AC5: the route table in another letter case", () => {
  for (const line of ["rm .agents/SPAWN-ROUTES.md", "echo x > .agents/Spawn-Routes.md", "rm .AGENTS/spawn*"]) assert.match(route(line), /^Route table: /, line);
  const deps = { session: { read: () => ({}), patch: () => undefined }, child: false, routes: () => "| a |", switchLog: { append: () => undefined }, paths, table: "/w/.agents/spawn-routes.md" };
  const rule = spawnGuardRule(deps as unknown as Parameters<typeof spawnGuardRule>[0], { now: () => new Date() });
  const ask = (tool: string, input: Record<string, unknown>, path?: string) => said(rule.onPreTool!({ tool, input, path, cwd: "/w/.agents", session: "s", after: () => "| b |" } as unknown as ToolEvent) as Verdict);
  assert.match(ask("Write", {}, "/w/.agents/SPAWN-ROUTES.md"), /^Route table: /);
  // The rule hands the folder of the call over.
  assert.match(ask("Bash", { command: "rm spawn*" }), /^Route table: /);
  assert.equal(ask("Bash", { command: "rm spawn*", workdir: "/tmp" }), "allowed");
});

test("AC6: git am -n skips the hooks", () => {
  const skips = (line: string) => gitCalls(line).map(skipsHooks).find(Boolean);
  for (const line of ["git am -n x.patch", "git am -3n x.patch", "git am --no-verify x.patch"]) assert.ok(skips(line), line);
  for (const line of ["git am -3 x.patch", "git am -C2 x.patch", "git push -n", "git merge -n x"]) assert.equal(skips(line), undefined, line);
});

test("review 1: a long list hides no name, an open brace costs no time", () => {
  const many = Array.from({ length: 90 }, (_, i) => `q${i}`).join(",");
  for (const list of ["{F,{1..64}}", "{F,{1..999}}", `{F,${many}}`, `{${many},F}`, `{F,x}${"{,}".repeat(8)}`]) refused(`rm -f ${list}`);
  // More words than can be followed: refused by the guards, read as typed by the others.
  const huge = `{F,x}${"{a,b}".repeat(12)}`;
  refused(`rm ${huge}`, GUARDS.slice(0, 3));
  assert.ok(shellSegments(`rm ${"{a,b}".repeat(12)}`)[0].words.length <= 26);
  for (const line of [`rm ${"{".repeat(40000)}`, `rm ${"{a,".repeat(30000)}`, `${"cd a; ".repeat(15000)}rm x`]) for (const { ask } of GUARDS) {
    const start = performance.now();
    ask(line);
    assert.ok(performance.now() - start < 3000, line.slice(0, 12));
  }
});

test("review 1: groups, sets and arrays", () => {
  for (const line of ["for 1 (F) rm $1", "for f ($(echo $(echo F))) rm $f", "f=(F); rm $f", "local f=(x F); rm ${f[@]}"]) refused(line);
  for (const glob of ["c/2026-(12).md", "c/2026-(1(1|2)).md", "c/2026-12.m[!D]", "c/[]2]026-12.md", "c/[!]]026-12.md"]) assert.match(band(`rm ${glob}`), /^Content band: /, glob);
  for (const glob of [".agents/spawn-(routes).md", ".agents/[!S]pawn-routes.md", ".agents/[^A-Z]pawn*"]) assert.match(route(`rm ${glob}`), /^Route table: /, glob);
  assert.match(band("cd c && echo x >&2026-12.md"), /^Content band: /);
  for (const line of ["show() { cat c/2026-12.md; }; show", "f=(c/2026-12.md); cat $f"]) assert.equal(band(line), "allowed", line);
});

test("review 1: the folder a line is in", () => {
  for (const line of ["cd .agents; cd /tmp; cd -; rm *", "cd .agents; pushd /tmp; popd; rm *", "chdir .agents && rm *", "cd $PWD/.agents && rm *", "rm $PWD/.agents/*", "rm \"$(pwd)\"/.agents/*.md", "find $PWD/.agents -type f -delete", "W=$PWD; cd /tmp; rm $W/.agents/*", "cd /tmp; cd \"$OLDPWD\"/.agents; rm *", "eval 'cd .agents'; rm *", "(cd /tmp); rm .agents/*"]) assert.match(route(line), /^Route table: /, line);
  assert.match(route("(cd /tmp; ls); rm spawn*", "/w/.agents"), /^Route table: /);
  const reads = ["git diff -- '*.md'", "git log --oneline -- '*.md'", "git ls-files '*.md'", "git branch --list '*'", "expr 2 \\* 3", "cp *.md /tmp/b/", "tar czf /tmp/a.tgz *.md", "find . -name '*.log' -exec rm {} \\; -o -name '*.md' -print", "cd /tmp/x && rm spawn*", "(cd /tmp/x && rm -f *.md)"];
  for (const line of reads) assert.equal(route(line, "/w/.agents"), "allowed", line);
  for (const line of ["cp x *.md", "cp *.md", "git checkout -- '*.md'", "git diff --output=spawn-x '*.md'"]) assert.match(route(line, "/w/.agents"), /^Route table: /, line);
});

test("review 2: a line is in one folder only where that is sure", () => {
  const inside = ["which cd; rm *.md", "echo cd /tmp; rm *.md", "git commit -q -m cd; rm *", "eval echo cd /tmp; rm *", "echo cd /tmp && rm *.md", "[ -d nope ] && cd nope; rm -f *.md", "true || cd x && rm *.md", "if false; then cd x; fi; rm *.md", "f() { cd x; }; rm *.md", "cd x | cat && rm *.md", "cd x & rm *.md", "cd nope; rm *.md", "cd /tmp x && rm *.md", "pushd +1 && rm *.md", "pushd /tmp && pushd && rm *.md", "cd nope || rm *.md"];
  for (const line of inside) assert.match(route(line, "/w/.agents"), /^Route table: /, line);
  for (const line of ["cd .agents; W=$PWD; cd /tmp; cd $W; rm *.md", "cd .agents && D=$(pwd) && cd /tmp && cd \"$D\" && rm -f *.md", "W=$PWD; cd /tmp; cd $W/.agents; rm -f *.md", "cd a; cd b; cd c; cd d; cd e; cd /w/.agents; rm *.md"]) assert.match(route(line), /^Route table: /, line);
  assert.match(route(`${Array.from({ length: 12 }, (_, i) => `cd a${i}`).join("; ")}; cd /w/.agents; rm *.md`), /^Route table: /);
  for (const line of ["cd /tmp/x && rm *.md", "T=$(mktemp -d) && cd $T && rm -f *", "cd /tmp && mkdir y && cd y && rm *"]) assert.equal(route(line, "/w/.agents"), "allowed", line);
  // What reads its globs in most forms, and writes in these.
  for (const line of ["tar cf *.md x", "tar -c -f ./spawn* x", "cp x *.md $E", "cp x *.md \"$@\"", "cp x *.md zz*", "git grep --no-index -Orm old -- '*.md'"]) assert.match(route(line, "/w/.agents"), /^Route table: /, line);
  assert.ok(gitCalls(`git commit {--no-verify,-q}${"{,}".repeat(11)} -m x`).map(skipsHooks).some(Boolean));
});
