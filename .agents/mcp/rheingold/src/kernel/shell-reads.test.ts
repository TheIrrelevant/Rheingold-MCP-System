/*
 * ---metadata---
 * type: test
 * @description: GFU-05 AC1, what a call of a command that otherwise reads writes: its target, any file it names (with the kind), or nothing; everyday reads that look like writes give nothing.
 * @layer: test
 * @depends: kernel/index.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-05)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readingCall, shellSegments } from "./index.ts";

/** The call as a shell would hand it over: the first word is the command. */
const call = (command: string) => {
  const [name, ...args] = shellSegments(command)[0].words;
  return readingCall(name, args);
};

test("AC1: what a reading command writes, a file it names as its target", () => {
  for (const command of [
    "sort a -o b", "sort -ob a", "sort -uo b a", "sort -t : -k 2 -o b a", "sort --output=b a", "sort --output b a", "sort --out=b a", "sort --o=b a",
    "uniq a b", "uniq - b", "uniq -c a b", "uniq -f 1 a b", "uniq -f1 -s 2 a b", "uniq +1 a b", "uniq --skip-fields 1 a b", "uniq -- a b",
    "diff --output=b a c", "diff --output b a c", "less -o b a", "less -Nob a", "less --log-file=b a", "more -Ob a", "awk -ob 1 a", "uniq -- -input b", "uniq -- +1 b", "uniq +1 -- a b"
  ]) assert.deepEqual(call(command).files, ["b"], command);
  assert.deepEqual(call("file -C -m a").files, ["."]);
  assert.deepEqual(call("uniq a -out").files, ["-out"]);
  assert.deepEqual(call("uniq a +1").files, ["+1"]);
  // The names of Object methods are no commands of the table (review 1 CR-3).
  for (const command of ["toString", "constructor a b", "hasOwnProperty a", "__proto__ a"]) assert.deepEqual(call(command), { files: [], any: [], named: [] }, command);
});

test("AC1: what a reading command writes, any file it names", () => {
  for (const command of [
    "sed -n 'w b' a", "sed -n '1,/x/ w b' a", "sed 's/x/y/w b' a", "sed 's|x|y|gw b' a", "sed -n '/a/{w b\n}' a", "sed -n -e 'y/a/b/;w b' a", "sed -ne'w b' a", "sed 's/[/]/x/w b' a", "sed -f a.sed a", "sed -nfa.sed a", "sed -n \"$SCRIPT\" a", "sed 's/x/y/e' a",
    "awk '{print > \"b\"}' a", "awk '{printf \"x\" >> \"b\"}' a", "awk '{print | \"cat > b\"}' a", "awk 'BEGIN{\"touch b\" | getline}' a", "awk 'BEGIN{system(\"touch b\")}' a", "awk -F '|' '{print > \"b\"}' a", "awk -v f=b '{print > f}' a",
    "awk '{print $1,\n$2 > \"b\"}' a", "awk '{i++ / 2; print > \"b\"; z = 1 / 1}' a", "awk '/\"/ {print > \"b\"}' a", "awk '# say \"x\n{print > \"b\"}' a", "awk -f p.awk a", "awk -i inplace 1 a", "awk \"$PROGRAM\" a", "awk 'print \"a' a",
    "awk -- '-1 {print > \"b\"}' a", "awk '{print > \"b\"}' a -e 1", "awk --field-separator 'BEGIN{print > \"b\"}' 1", "awk -e '{print > \"b\"}' a", "sed 'w b' a -e p", "sed -- 'w b' a", "sed 's/a/b/ w b' a", "sed 's/[[:alpha:]/]x/y/w b' a", "sed 's/[]/]x/y/w b' a",
    // Review 2, CR-4: a slash that divides hides nothing, a slash that begins a pattern neither.
    ...["4. / 2", "4                                                                                          / 2", "1e3 / 2", ".5 / 2", "length / 2", "getline / 2", "a ++ / 2", "a[1] / 2", "(a) / 2", "\"4\" / 2"].map((sum) => `awk 'BEGIN {x = ${sum}; print 1 > "b"; y = 1 / 1}'`),
    ...["if (1) /\"\"/", "while (0) /\"\"/", "for (;0;) /\"\"/", "if (1) x; else /\"\"/", "print /\"\"/", "x = !/\"\"/"].map((part) => `awk 'BEGIN {${part}; print 1 > "b"; x = "c"}'`),
    "awk -e1 'BEGIN {print > \"b\"}'", "awk --source=1 'BEGIN {print > \"b\"}'", "awk -xv 'BEGIN {print > \"b\"}'",
    "sed -n ':a;a\\\nw b' a", "sed -n 'b;a\\\nw b' a", "sed -n ':a}a\\\nw b' a", `sed -n 's/[${"q".repeat(600)}/]x/y/w b' a`,
    "find . -fprint b", "find . -fprint0 b", "find . -fprintf b x", "find . -fls b"
  ]) assert.deepEqual(call(command).any, ["program"], command);
  for (const command of ["find . -exec rm {} +", "find . -execdir rm {} +", "find . -ok rm {} +", "find . -okdir rm {} +"]) assert.deepEqual(call(command).any, ["exec"], command);
  for (const command of ["find . -delete", "find . -rm"]) assert.deepEqual(call(command).any, ["delete"], command);
  for (const command of ["sed -i '' s/a/b/ a", "sed -i.bak s/a/b/ a", "sed -I '' s/a/b/ a", "sed -ni '' p a", "sed --in-place=.bak s/a/b/ a", "sed -i s/a/b/ a"]) assert.deepEqual(call(command).any, ["in-place"], command);
  assert.deepEqual(call("sed -i '' 'w b' a").any, ["program", "in-place"]);
  for (const command of ["sed -n 'w dir/b' a", "awk '{print > \"dir/b\"}' a", "awk '{print | \"cat >dir/b\"}' a", "awk -v f=dir/b '{print > f}' a", "awk '{print > f}' f=dir/b a", "awk -F dir/b 'BEGIN {print 1 > FS}' a", "awk -Fdir/b 'BEGIN {print 1 > FS}' a", "awk 'BEGIN {print > ARGV[2]}' a dir/b", "awk 'BEGIN {print > ARGV[2]}' a -F dir/b", "awk 'BEGIN {print > ARGV[2]}' a dir/b -e b", "awk 'BEGIN {print > ARGV[2]}' a dir/b -e dir/b"]) {
    assert.ok(["a", "dir/b"].every((path) => call(command).named.includes(path)), command);
  }
});

test("AC1: what a reading command writes, nothing for a read", () => {
  for (const command of [
    "sort a b", "sort -k 1o a", "sort -t -o a", "sort -u a", "uniq a", "uniq -c a", "uniq -f 1 a", "uniq --skip-fields 1 a", "uniq a -", "uniq", "diff a b", "diff --old-line-format=x a b", "less a", "less -N a", "file a", "file -f a",
    "sed -n 5p a", "sed -n '$p' a", "sed 's/w/x/' a", "sed -n '/w/p' a", "sed 's/a/w b/' a", "sed 's#/w#w#g' a", "sed -E 's/(e|w)$/\\1/' a", "sed ':a;N;$!ba;s/\\n/ w /g' a", "sed '/^#/d;/^$/d' a", "sed '1i\\\nw b' a", "sed 'y/we/ew/' a", "sed -n '\\,w,p' a", "sed -n '/a/,/w/{=;p;}' a", "sed 10q a", "sed 's/[[:space:]]*w/x/' a", "sed -e 's/w/x/' -e '/^w/d' a", "sed -n p -- a",
    "awk '$3 > 5' a", "awk '$3 > 5 {print $1}' a", "awk '{print $1}' a", "awk '{print $1 \" -> \" $2}' a", "awk '/a|b/ {print}' a", "awk '$1 || $2 {print}' a", "awk -F '|' '{print $2}' a", "awk -F'|' '{print $2}' a", "awk '{print $1} $3 > 5' a",
    "awk '{if ($1 > 5) print; else print $2}' a", "awk '{n = $1 / 2; print n / 3}' a", "awk '# print > \"b\"\n1' a", "awk '$NF' a", "awk 'NR==1, /w/ {print; next} END {print NR}' a", "awk '{print length(\"a|b\")}' a", "awk 'NF\n/a|b/' a", "awk '{if (NF) /a|b/; print}' a", "awk '{x = $1 / 2 / 3; print x}' a", "awk '!/a|b/ && $1 ~ /c>d/ {print $1}' a", "awk -F '[|>]' '{print $2}' a", "awk -v 's=a > b' '{print s}' a",
    "find . -name w", "find . -name '*.ts' -print0", "find . -type f -newer a", "grep -o b a", "cat a b", "cp a b"
  ]) {
    const { files, any } = call(command);
    assert.deepEqual({ files, any }, { files: [], any: [] }, command);
  }
});
