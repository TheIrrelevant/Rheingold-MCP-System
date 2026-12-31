/*
 * ---metadata---
 * type: test
 * @description: GAT-05b, the counterexamples of review 2: nested command lines, comments, here-strings, heredoc bodies with their quotes, flags of shells and python modules, the one place a copied tree comes to. In a free session on the closed records folder, so every wrong refusal shows too.
 * @layer: test
 * @depends: testkit/gate-hosts.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-05b review 2)
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hosts } from "./testkit/gate-hosts.test.ts";
import { workspace } from "./testkit/gate-tasks.test.ts";

const A = ".agents/gates/A.json";
function free() {
  const w = workspace();
  const h = hosts(w);
  for (const dir of [".agents/gates", "backup/gates"]) mkdirSync(join(w.root, dir), { recursive: true });
  writeFileSync(join(w.root, A), "{}");
  h.start("claude", "free", "engineer");
  const run = (command: string) => {
    const out = h.shell("claude", "free", command) as { allow: boolean; reason?: string };
    return out.allow ? "allowed" : out.reason ?? "";
  };
  return { h, run };
}
/** Every command of a list against the records; no rule may throw on one. */
function check(refused: string[], allowed: string[]) {
  const { h, run } = free();
  for (const command of refused) assert.match(run(command), /only the engine writes there/, command);
  for (const command of allowed) assert.equal(run(command), "allowed", command);
  assert.deepEqual(h.errors, []);
}

test("review 2 F13: a command line in a command line keeps its substitutions", () => {
  check(
    [`bash -c "echo $(pwd) > ${A}"`, `bash -c "echo $(rm ${A})"`, `bash -c "bash -c 'echo $(pwd) > ${A}'"`, `echo "$(bash -c "echo $(date) > ${A}")"`],
    [`bash -c "echo $(pwd)"`, `bash -c "echo $(pwd) > docs/a"`, `node -e "console.log($(date))"`]
  );
});

test("review 2 F14: comments and unclosed brackets do not swallow the next command", () => {
  check(
    [`(cd docs && ls # don't fail\n)\necho x > ${A}`, `ls # it's fine (\nrm ${A}`, `(cd docs; echo ")") ; rm ${A}`, `(rm ${A}`],
    [`ls # rm ${A}`, `echo a#b > docs/a`, `(cd .agents && ls # don't\n)\necho x > gates-notes.md`]
  );
});

test("review 2 F15: a here-string is code for a shell and may hold a substitution", () => {
  check(
    [`bash <<< 'echo x > ${A}'`, `cat <<< "$(echo x | tee ${A})"`, `cat < "$(tee ${A})"`, `python3 <<< 'open("${A}","w")'`],
    [`cat <<< 'echo x > ${A}'`, `cat <<< "see ${A}"`, `tee docs/a <<< "${A}"`, `bash <<< 'cat ${A}'`]
  );
});

test("review 2 F16: a heredoc body keeps its quotes, and only its own text", () => {
  check(
    [`bash <<'EOF'\necho 'x' > '${A}'\nEOF`, `cat <<EOF\n$(rm ${A})\nEOF`, `cat <<'EOF' > ${A}\nit's\nEOF`, `cat > docs/a <<'EOF'\nit's (\nEOF\nrm ${A}`, `python3 - <<-"END"\n\topen('${A}', 'w')\n\tEND`, `cat <<A; cat <<B\n'\nA\n"\nB\nrm ${A}`, `echo "a <<EOF"\nrm ${A}`],
    [`bash <<'EOF'\necho 'example > ${A}'\nEOF`, `bash <<'EOF'\necho x > 'My Docs/a.txt'\nEOF`, `cat <<'EOF'\n$(rm ${A})\nEOF`, `git commit -m "$(cat <<'EOF'\nfix: don't write > ${A} (never)\nEOF\n)"`, `echo "a << b > ${A}"`]
  );
});

test("review 2 F17: the flags of a shell end at its script", () => {
  check(
    [`bash fix.sh --out=${A}`, `bash fix.sh -c config.json ${A}`, `bash -x -o pipefail fix.sh ${A}`, `bash -euo pipefail -c 'rm ${A}'`, `bash -s <<'EOF'\nrm ${A}\nEOF`],
    [`bash ${A}`, `bash fix.sh <<'EOF'\nrm ${A}\nEOF`]
  );
});

test("review 2 F18: a python module writes what it is given, a test or reading one does not", () => {
  check([`python3 -m json.tool docs/a.json ${A}`, `python3 -m fixer ${A}`, `python3 -X dev -m json.tool --indent 2 a.json ${A}`], [`python3 -m json.tool ${A}`, `python3 -m pytest ${A}`, `python3 -m unittest tests.a`]);
});

test("review 2 F20: a moved folder comes to one place", () => {
  check(["cp -R backup/. .agents", "cp -R backup/gates .agents/", "mv backup/* .agents/"], ["mv backup .agents/", "cp -R backup .agents", "cp -R backup .agents/"]);
});

test("review 2 F20: a copy to a name that is not there yet becomes that folder", () => {
  const w = workspace();
  mkdirSync(join(w.root, "backup/gates"), { recursive: true });
  const h = hosts(w);
  h.start("claude", "free", "engineer");
  assert.equal(h.shell("claude", "free", "cp -R backup .agents").allow, false, "it would bring .agents/gates");
  assert.equal(h.shell("claude", "free", "cp -R backup .agents-old").allow, true);
});
