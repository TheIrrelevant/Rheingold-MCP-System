/*
 * ---metadata---
 * type: test
 * @description: GFU-06 through the rule engine: no command switches the git hooks off (AC1), a spawned child neither commits nor pushes, by shell or by a dw_ tool (AC2). Commands are judged as text, none is run.
 * @layer: test
 * @depends: testkit/hooks/adapters.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (GFU-06)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handle } from "./testkit/hooks/adapters.test.ts";

const root = mkdtempSync(join(tmpdir(), "gfu06-"));
mkdirSync(join(root, ".agents/personas/engineer"), { recursive: true });
writeFileSync(join(root, ".agents/personas/engineer/identity.md"), "# engineer\n");

/** A session with a persona, of the user or of a spawner; returns what the rules say to a tool call, "allowed" or the reason. */
function session(child: boolean) {
  const session_id = `gfu06-${randomUUID()}`;
  handle(root, { hook_event_name: "UserPromptSubmit", session_id, prompt: child ? "[rheingold persona=engineer]\nTASK: x" : "engineer", cwd: root }, { child });
  const says = (payload: object): string => {
    const out = handle(root, { session_id, cwd: root, ...payload }, { child });
    return out.kind !== "verdict" ? out.kind : out.verdict.allow ? "allowed" : out.verdict.reason ?? "";
  };
  return {
    tool: (tool_name: string, tool_input: Record<string, unknown>) => says({ hook_event_name: "PreToolUse", tool_name, tool_input }),
    cursorShell: (command: string) => says({ hook_event_name: "beforeShellExecution", command })
  };
}
const [parent, child] = [session(false), session(true)];

const SKIPS = [
  "git commit --no-verify", "git commit --no-verify -m x", "git commit -m x --no-verif", "git commit -n", "git commit -anm x", "git commit -m x -n", "git commit -mn -n", "git commit -Skey -n", "git -C repo push --no-verify", "git push origin main --no-verify", "git merge --no-verify x",
  "git am --no-verify a.patch", "git -c core.hooksPath=/dev/null commit -m x", "git -c user.name=x -c core.hookspath= push", "bash -c 'git commit --no-verify'", "sh -ec \"cd a && git commit -n -m x\"", "eval 'git push --no-verify'", "cd a && FOO=1 sudo git commit -nm x", "if true; then git commit -n; fi",
  "timeout 60 git push --no-verify", "echo \"$(git commit -n)\"", "/usr/bin/git commit -n",
  // Review 1, CR-1: the c among other flags of the shell.
  "bash -Ec 'git commit --no-verify -m x'", "bash -euo pipefail -c 'git commit -n'", "bash -c -e 'git commit -n'", "zsh -fc 'git push --no-verify'", "git commit --mess x -n", "git --config-env a.b=C commit -n"
];
const KEEPS = [
  "git commit -m '--no-verify is refused'", "git commit -m --no-verify", "git commit --message --no-verify", "git commit -mn", "git commit -am 'say -n'", "git commit -F notes -a", "git commit -C HEAD", "git commit -uno", "git commit -Snokey", "git commit --no-edit --amend", "git commit -- -n", "git commit --mess --no-verify", "bash x.sh -c 'git commit -n'", "git push -n", "git push -o --no-verify origin",
  "git log -n 3", "git merge -n x", "git add -n .", "git -c core.pager=cat log", "git config core.hooksPath", "grep -- --no-verify docs/a.md", "echo git commit --no-verify", "cat <<'E'\ngit commit --no-verify\nE"
];

test("AC1: git keeps its hooks", () => {
  for (const command of SKIPS) {
    for (const said of [parent.tool("Bash", { command }), parent.tool("Shell", { command }), parent.cursorShell(command)]) assert.match(said, /^Git hooks: .*Fix what the hook reports.*the ! prefix/, command);
  }
  for (const command of KEEPS) assert.equal(parent.tool("Bash", { command }), "allowed", command);
});

const COMMITS = [
  "git commit -m x", "git push", "git push origin main", "git merge x", "git revert HEAD", "git cherry-pick a1", "git rebase main", "git am a.patch", "git pull", "git -C repos/a commit -am x", "cd a && git add . && git commit -m x", "bash -c 'git commit -m x && git push'", "git push --dry-run --no-dry-run",
  "timeout 60 git push", "timeout -k 5 60 git push", "sudo -u kim git push", "nice -n 5 git push", "caffeinate -i git push", "env A=1 git commit -m x", "(cd a; git push)",
  // Review 1, CR-1 to CR-3: a dry run that is a value, a path or taken back.
  "bash -Ec 'git commit -m x'", "git commit -m --dry-run", "git commit --dry-run --no-dry-run -m x", "git commit -- --dry-run", "git commit --mess --dry-run", "git commit --dry-run --no-dry-ru -m x", "git commit --dry-run --no-d -m x", "git push --dry-run --no-dry-ru", "git push -n --no-dry", "git push --push-option --dry-run origin main", "git push --push-opt -n", "git push --repo -n", "git push origin -- -n"
];
const LOOKS = ["git status", "git diff", "git add a", "git push --dry-run", "git push -n", "git commit --dry-run", "git commit -m x --dry-run", "git push -o x -n", "git push --no-dry-run -n", "git log --grep push", "git stash list", "git show HEAD", "git fetch", "echo git push", "grep -rn 'git commit' docs", "git branch --contains x"];
const NAMES = (tool: string) => [`mcp__rheingold__${tool}`, `MCP:${tool}`, tool];
const SENDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["dw_git", ["commit", "push", "merge", "init", "clone", "switch", "tag.create", "branch.delete", "restore", "remote.set", "toString"]],
  ["dw_export", ["publish", "publishRetry", "update", "product-update", "bump-ds", "template-update"]],
  ["dw_board", ["upload", "save"]]
];
const READS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["dw_git", ["status", "log", "show", "diff", "blame", "branches", "tags", "mergeBase", "fetch", "identity", "catFile", "remotes", "stash.list", "add"]],
  ["dw_export", ["check", "tokens", "generate", "status", "publishStatus", "product-status", "product-preview", "template-check"]],
  ["dw_board", ["list", "read", "apply", "export"]],
  ["dw_edit", ["get", "set"]]
];
const each = (table: typeof SENDS, check: (tool: string, action: string) => void) => {
  for (const [tool, actions] of table) for (const name of NAMES(tool)) for (const action of actions) check(name, action);
};

test("AC2: a child leaves commit and push to its parent", () => {
  for (const command of COMMITS) {
    for (const said of [child.tool("Bash", { command }), child.cursorShell(command)]) assert.match(said, /^Child: git [\w-]+ belongs to the parent session/, command);
    assert.equal(parent.tool("Bash", { command }), "allowed", command);
  }
  for (const command of LOOKS) assert.equal(child.tool("Bash", { command }), "allowed", command);
  each(SENDS, (tool, action) => {
    assert.match(child.tool(tool, { action }), /^Child: dw_\w+ \S+ belongs to the parent session/, `${tool} ${action}`);
    assert.equal(parent.tool(tool, { action }), "allowed", `${tool} ${action}`);
  });
  each(READS, (tool, action) => assert.equal(child.tool(tool, { action }), "allowed", `${tool} ${action}`));
  // Review 1, CR-4: what is no text cannot be judged, and must not make the rule throw.
  for (const action of [undefined, null, 1, ["commit"], { toString: 1 }]) for (const tool of ["dw_git", "dw_export", "dw_board"]) assert.match(child.tool(tool, { action }), /^Child: dw_\w+ without a readable action/, `${tool} ${JSON.stringify(action)}`);
});
