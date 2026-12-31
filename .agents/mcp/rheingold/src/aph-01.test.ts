/*
 * ---metadata---
 * type: test
 * @description: APH-01 acceptance tests: a patch on an existing test needs the user's word (AC1), one that cannot be read counts for every test (AC2), one that is only looked at passes (AC3), patch is a write (AC4); no shell line (AC5), copy (AC6) or patch (AC7) sets a design to approved, asked by the live rule list on both shell hooks, while daily work passes (AC8).
 * @layer: test
 * @depends: plugins.ts, testkit/gate-flow.test.ts, testkit/gate-tasks.test.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: three false alarms of the review
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createConfig } from "./infra/config.ts";
import { createClock, createFs, createHasher, createLog, createPaths } from "./infra/index.ts";
import type { Ctx, Infra } from "./kernel/index.ts";
import { hookEngine, hookInfra } from "./plugins.ts";
import { task } from "./testkit/gate-flow.test.ts";
import { workspace } from "./testkit/gate-tasks.test.ts";

const put = (root: string, path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const edit = (file: string, from: string, to: string) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-${from}\n+${to}\n`;
const fresh = (file: string, line = "x") => `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+${line}\n`;
const OLD = "src/old.test.ts";
const WORD = /repos\/app\/src\/old\.test\.ts is a test from before EDT-06/;
const HOW = /cannot be read here.*"git apply <file>" or "patch -p1 -i <file>"/;

/** EDT-06 is implementing in repos/app; the patches lie in docs/. `runs` gives the reason of a refusal, or "allowed". */
async function patches() {
  const t = await task({}, undefined, (root) => (put(root, `repos/app/${OLD}`, "old\n"), put(root, "repos/app/src/a.ts", "a\n")));
  const doc = (name: string, text: string) => put(t.w.root, `docs/${name}.patch`, text);
  doc("code", edit("src/a.ts", "a", "b") + fresh("src/new.test.ts"));
  doc("old", edit(OLD, "old", "new"));
  doc("top", edit(`repos/app/${OLD}`, "old", "new"));
  doc("rename", `diff --git a/${OLD} b/src/n.ts\nsimilarity index 100%\nrename from ${OLD}\nrename to src/n.ts\n`);
  doc("none", "no patch at all\n");
  const runs = (command: string, folder?: string, id = "dev") => {
    const out = t.h.shell("claude", id, command, folder) as { allow: boolean; reason?: string };
    return out.allow ? "allowed" : out.reason ?? "";
  };
  return { ...t, runs };
}

test("AC1: a patch on an existing test needs the user's word", async () => {
  const t = await patches();
  for (const line of ["git -C repos/app apply ../../docs/code.patch", "P=../../docs/code.patch; git -C repos/app apply $P", "patch -d repos/app -p1 -i ../../docs/code.patch", "git -C repos/app apply -3 --whitespace fix ../../docs/code.patch"]) assert.equal(t.runs(line), "allowed", line);
  const lines = [
    "git -C repos/app apply ../../docs/old.patch", "git -C repos/app apply -3 -- ../../docs/old.patch", "git -C repos/app apply -R ../../docs/old.patch", "git -C repos/app am ../../docs/old.patch",
    "P=../../docs/old.patch; git -C repos/app apply $P", "patch -d repos/app -p1 -i ../../docs/old.patch", "cd repos/app && patch -p1 -i ../../docs/old.patch", "cd repos/app/src && patch -p2 -i ../../../docs/old.patch",
    "git -C repos/app apply ../../docs/rename.patch", "bash -c 'cd repos/app && git apply ../../docs/old.patch'", "git -C repos/app apply ../../docs/code.patch ../../docs/old.patch", "patch repos/app/src/old.test.ts docs/old.patch"
  ];
  for (const line of lines) assert.match(t.runs(line), WORD, line);
  assert.match(t.runs("git apply --directory=repos/app docs/old.patch"), WORD);
  assert.match(t.runs("git apply docs/top.patch"), WORD);
  t.h.prompt("claude", "dev", "approve tests EDT-06");
  for (const line of lines) assert.equal(t.runs(line), "allowed", line);
  t.h.prompt("claude", "dev", "go on");
  assert.match(t.runs(lines[0]), WORD, "for that turn");
});

test("AC2: a patch that cannot be read counts for every test", async () => {
  const t = await patches();
  const lines = [
    "patch -p1 < ../../docs/code.patch", "cat ../../docs/code.patch | git apply", "git apply - < ../../docs/code.patch", "git apply <<'EOF'\nx\nEOF", "git apply ../../docs/gone.patch",
    "git diff > ../../docs/mine.patch && git apply ../../docs/mine.patch", "patch -i ../../docs/code.patch", "git apply ../../docs/none.patch", "git am < ../../docs/code.patch"
  ];
  for (const line of lines) {
    const said = t.runs(line, "repos/app");
    assert.match(said, WORD, line);
    assert.match(said, HOW, line);
  }
  assert.equal(t.runs("patch -p1 -i ../../docs/code.patch", "repos/app"), "allowed", "the same patch as a file");
});

test("AC3: a patch that is only looked at passes", async () => {
  const t = await patches();
  for (const line of ["git apply --check", "git apply --stat", "git apply --numstat", "git apply --summary", "patch --dry-run -p1 -i"]) assert.equal(t.runs(`${line} ../../docs/old.patch`, "repos/app"), "allowed", line);
  for (const line of ["git am --abort", "patch --version", "patch --help"]) assert.equal(t.runs(line, "repos/app"), "allowed", line);
  for (const line of ["git apply --stat --apply", "git apply --cached"]) assert.match(t.runs(`${line} ../../docs/old.patch`, "repos/app"), WORD, line);
});

test("AC4: patch is a write", async () => {
  const t = await patches();
  const source = "patch -d repos/app -p1 -i ../../docs/code.patch";
  const outside = mkdtempSync(join(tmpdir(), "aph01-"));
  assert.equal(t.runs(source), "allowed");
  put(t.w.root, "docs/record.patch", edit(".agents/gates/EDT-06.json", "{", "["));
  t.h.start("claude", "free", "engineer");
  for (const line of ["patch -p1 -i docs/record.patch", "git apply docs/record.patch"]) assert.match(t.runs(line, undefined, "free"), /only the engine writes there/, line);
  await t.submit();
  assert.match(t.runs(source), /waits for the verdict/);
  assert.equal(t.runs(`patch -d ${outside} -p1 -i ${join(t.w.root, "docs/code.patch")}`), "allowed");
});

const APP = "GITHUB/App/ARCHITECTURE.md";
const design = (status: string) => `---\ntype: architecture\nstatus: ${status}\n---\n\n# App\n`;
const DENIED = /^(?!allowed).*ARCHITECTURE\.md is not approved.*"approve architecture".*Edit or Write/s;

/** The arch rule of the live list; App is a draft, Kit and docs/ready.md are approved. */
function designs() {
  const { root } = workspace();
  for (const [path, status] of [[APP, "draft"], ["GITHUB/Kit/ARCHITECTURE.md", "approved"], ["GITHUB/Kit/adr/0001-k.md", "approved"], ["docs/draft.md", "draft"], ["docs/ready.md", "approved"], ["docs/work/ARCHITECTURE.md", "approved"]]) put(root, path, design(status));
  const ctx: Ctx = { config: createConfig(root, { RHEINGOLD_NO_CALENDAR: "1" }), paths: createPaths(root), clock: createClock(), hash: createHasher(), log: createLog() };
  const io = { fs: createFs(), calendar: { read: () => ({ ok: true }), sync: () => ({ ok: true }) }, load: async () => ({}) } as unknown as Infra;
  const id = `aph01-${randomUUID()}`;
  const ask = (payload: object, host: "claude" | "cursor" = "claude"): string => {
    const out = hookEngine(ctx, hookInfra(ctx, io), ["arch"], host)({ session_id: id, conversation_id: id, cwd: root, ...payload });
    return out.kind === "verdict" && !out.verdict.allow ? out.verdict.reason ?? "" : "allowed";
  };
  return { root, ask, runs: (command: string) => ask({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } }), says: (prompt: string) => ask({ hook_event_name: "UserPromptSubmit", prompt }) };
}

test("AC5: a shell line does not approve a design", () => {
  const t = designs();
  const sed = `sed -i '' 's/status: draft/status: approved/' ${APP}`;
  const lines = [
    sed, sed.replace("approved", "Approved"), `cat > ${APP} <<'EOF'\n${design("approved")}EOF`, `python3 - <<'EOF'\np = "${APP}"\ns = open(p).read()\nopen(p, "w").write(s.replace("draft", "approved"))\nEOF`,
    `S=approved; sed -i '' "s/draft/$S/" ${APP}`, `bash -c "${sed}"`, "sed -i '' 's/draft/approved/' GITHUB/App/*.md", `echo 'status: approved' | tee ${APP}`, "echo 'status: approved' > GITHUB/New/ARCHITECTURE.md", "cd GITHUB/Kit/adr && echo 'status: approved' > 0002-n.md && cat ../ARCHITECTURE.md"
  ];
  for (const line of lines) assert.match(t.runs(line), /is not approved.*"approve architecture".*Edit or Write/s, line);
  assert.match(t.runs(sed), DENIED);
  t.says("approve architecture");
  for (const line of lines) assert.equal(t.runs(line), "allowed", line);
  t.says("go on");
  assert.match(t.runs(sed), DENIED, "for that turn");
});

test("AC6: an approval is not copied", () => {
  const t = designs();
  for (const line of [`cp docs/draft.md ${APP}`, "mv GITHUB/Kit/adr/0001-k.md GITHUB/Kit/adr/0002-k.md", `cp docs/ready.md ${join(tmpdir(), "ARCHITECTURE.md")}`, `grep '^#' docs/ready.md > ${APP}`]) assert.equal(t.runs(line), "allowed", line);
  for (const line of [`cp docs/ready.md ${APP}`, `mv docs/ready.md ${APP}`, `ln -sf ../../docs/ready.md ${APP}`, `ln docs/ready.md ${APP}`, "ln -s ../../docs/work/ARCHITECTURE.md GITHUB/App", `cat docs/ready.md > ${APP}`, "cp GITHUB/Kit/ARCHITECTURE.md GITHUB/App/", "cp GITHUB/Kit/adr/0001-k.md GITHUB/App/adr/0001-k.md"]) {
    assert.match(t.runs(line), /is not approved.*from an approved file/s, line);
  }
});

test("AC7: a patch does not approve a design", () => {
  const t = designs();
  const change = (from: string, to: string) => `diff --git a/ARCHITECTURE.md b/ARCHITECTURE.md\n--- a/ARCHITECTURE.md\n+++ b/ARCHITECTURE.md\n@@ -3 +3 @@\n-${from}\n+${to}\n`;
  put(t.root, "docs/title.patch", change("# App", "# B, the approved one"));
  put(t.root, "docs/yes.patch", change("status: draft", "status: approved"));
  put(t.root, "docs/two.patch", change("# App", "# New") + fresh("release.md", "status: approved"));
  put(t.root, "docs/both.patch", fresh("release.md") + change("status: draft", "status: approved"));
  put(t.root, "docs/plain.patch", change("status: draft", "status: approved").replace(/^diff.*\n/, ""));
  put(t.root, "docs/back.patch", change("status: approved", "status: draft"));
  for (const line of ["git -C GITHUB/App apply ../../docs/title.patch", "git diff > /tmp/x.patch && git apply /tmp/x.patch", "git am docs/gone.patch", "patch --version", "git -C GITHUB/App apply ../../docs/two.patch"]) assert.equal(t.runs(line), "allowed", line);
  for (const line of ["git -C GITHUB/App apply ../../docs/yes.patch", "git -C GITHUB/App apply -R ../../docs/back.patch", "patch -d GITHUB/App -p1 -i ../../docs/yes.patch", "git -C GITHUB/App apply ../../docs/both.patch", "git -C GITHUB/App apply ../../docs/plain.patch"]) assert.match(t.runs(line), DENIED, line);
  for (const line of ["cd GITHUB/App && patch -p1 < ../../docs/yes.patch", "printf '+status: approved' > docs/new.patch && git -C GITHUB/App apply ../../docs/new.patch"]) assert.match(t.runs(line), /cannot be read here.*"git apply <file>" or "patch -p1 -i <file>"/, line);
  t.says("approve architecture");
  assert.equal(t.runs("git -C GITHUB/App apply ../../docs/yes.patch"), "allowed");
});

test("AC8: both shell hooks ask, and daily work passes", () => {
  const t = designs();
  for (const line of [
    `cat ${APP} | grep approved`, `git add ${APP} && git commit -m 'approved by the user'`, "git checkout -- ARCHITECTURE.md", "git pull", "mkdir -p docs/done && mv docs/work docs/done", `cat > ${APP} <<'EOF'\n# App\nEOF`,
    `sed -i '' 's/# App/# B/' ${APP}`, "sed -i '' 's/# App/# approved/' GITHUB/Kit/ARCHITECTURE.md", `cat > docs/note.md <<'EOF'\nstatus: approved\nEOF`
  ]) assert.equal(t.runs(line), "allowed", line);
  const command = `echo 'status: approved' > ${APP}`;
  assert.match(t.runs(command), DENIED);
  assert.match(t.ask({ hook_event_name: "beforeShellExecution", command }, "cursor"), DENIED);
  assert.equal(readFileSync(join(t.root, APP), "utf8"), design("draft"), "nothing ran");
});
