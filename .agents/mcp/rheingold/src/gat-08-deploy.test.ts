/*
 * ---metadata---
 * type: test
 * @description: GAT-08a, AC3 negative: the deployment check names every part that is missing on a host, in a registration, in the config or in a running server, and says complete only when none is. The script itself runs on an empty workspace, which it leaves empty, and beside a running process that stands for a server.
 * @layer: test
 * @depends: features/gates/logic/coverage.ts, scripts/gate-coverage.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { HOOK, missingParts, SERVER, serversOf, type Deployment } from "./features/gates/logic/coverage.ts";
import { createPaths } from "./infra/index.ts";

const ROOT = "/ws of mine";
const CHILD_TOOLS = ["gate_status", "gate_submit_ux", "gate_submit_review"];
const paths = createPaths(ROOT);
const script = join(import.meta.dirname, "../scripts/gate-coverage.ts");
const run = (file: string, host: string) => ({ type: "command", command: `/bin/node --experimental-strip-types ${file} ${host}` });
const groups = (events: string[], hook: object, more: object = {}) => Object.fromEntries(events.map((event) => [event, [{ ...more, hooks: [hook] }]]));
const servers = JSON.stringify({ mcpServers: { rheingold: { command: "/bin/node", args: ["--experimental-strip-types", `${ROOT}/${SERVER}`] } } });
const approve = (tool: string) => `[mcp_servers.rheingold.tools.${tool}]\napproval_mode = "approve"\n`;

const complete = (): Record<string, string> => ({
  ".claude/settings.json": JSON.stringify({ permissions: {}, hooks: groups(["UserPromptSubmit", "PreToolUse"], run(`"$CLAUDE_PROJECT_DIR/${HOOK}"`, "claude"), { matcher: "*" }) }),
  ".codex/hooks.json": JSON.stringify({ hooks: groups(["UserPromptSubmit", "PreToolUse"], run(`"${ROOT}/${HOOK}"`, "codex")) }),
  ".cursor/hooks.json": JSON.stringify({ version: 1, hooks: Object.fromEntries(["beforeSubmitPrompt", "preToolUse", "beforeShellExecution"].map((event) => [event, [run(HOOK, "cursor")]])) }),
  ".agents/hooks.json": JSON.stringify({ rheingold: { PreInvocation: [run("mcp/rheingold/src/hook.ts", "agy")], ...groups(["PreToolUse"], run("mcp/rheingold/src/hook.ts", "agy"), { matcher: "*" }) } }),
  ".mcp.json": servers, ".cursor/mcp.json": servers, "~/.gemini/config/mcp_config.json": servers,
  ".codex/config.toml": `[mcp_servers.rheingold]\ncommand = "/bin/node"\nargs = ["--experimental-strip-types", "${ROOT}/${SERVER}"]\n\n${CHILD_TOOLS.map(approve).join("\n")}`,
});
const roles = { planner: ["planner"], developer: ["engineer"], reviewer: ["critic"], ux: ["uxer"] };
const checks = { "repos/app": { command: ["npm", "test"], minutes: 5 } };
/** The complete deployment with some files changed (undefined = gone). */
const missing = (files: Record<string, string | undefined> = {}, over: Partial<Deployment> = {}) => {
  const all: Record<string, string | undefined> = { ...complete(), ...files };
  return missingParts({ rules: ["session-gate", "gates", "file-rules"], tools: true, text: (path) => all[path], program: (path) => path === "/bin/node", gates: { roles, checks }, servers: [{ pid: 7, started: 2000 }], changed: 1000, ...over }, paths);
};
const edit = (file: string, from: string, to: string) => {
  const text = complete()[file];
  assert.ok(text.includes(from), `${file} has ${from}`);
  return { [file]: text.replace(from, to) };
};
const only = (found: string[], words: RegExp) => assert.ok(found.length === 1 && words.test(found[0]), JSON.stringify(found));

test("AC3: every part in place on four hosts -> nothing is missing", () => {
  assert.deepEqual(missing(), []);
  assert.deepEqual(missing({}, { servers: [] }), [], "no session is open");
});

test("AC3 negative: unregistered hook or stale host -> deployment check reports incomplete coverage", () => {
  only(missing({}, { tools: false }), /^tools: /);
  only(missing({}, { rules: ["session-gate"] }), /^rule: gatesHook is not in HOOK_RULES/);
  only(missing({}, { rules: ["gates", "session-gate"] }), /after session-gate/);
  only(missing({}, { servers: [{ pid: 7, started: 999 }, { pid: 8, started: 1000 }] }), /process 7 started before/);
  only(missing({}, { servers: undefined }), /could not be listed/);
});

test("AC3 negative: a host whose hook is gone, narrowed, another one or for another host is named", () => {
  only(missing(edit(".claude/settings.json", "PreToolUse", "PostToolUse")), /^claude: .*every PreToolUse/);
  only(missing(edit(".claude/settings.json", '"matcher":"*"', '"matcher":"Write|Edit"')), /^claude: .*every UserPromptSubmit/);
  only(missing(edit(".codex/hooks.json", `${ROOT}/${HOOK}`, `/elsewhere/${HOOK}`)), /^codex: /);
  only(missing(edit(".codex/hooks.json", `${HOOK}\\" codex`, `${HOOK}\\" claude`)), /^codex: /);
  only(missing(edit(".cursor/hooks.json", "beforeShellExecution", "afterShellExecution")), /^cursor: .*beforeShellExecution/);
  only(missing(edit(".agents/hooks.json", "mcp/rheingold", ".agents/mcp/rheingold")), /^agy: .*PreInvocation/);
  // Looks registered, runs nothing (review 1 F1, F2).
  assert.equal(missing(edit(".codex/hooks.json", '"hooks"', '"hooks_backup"')).length, 2);
  only(missing(edit(".cursor/hooks.json", "/bin/node", "/bin/echo")), /^cursor: /);
  only(missing(edit(".cursor/hooks.json", '"type":"command"', '"type":"prompt"')), /^cursor: /);
  // Review 2 F10, F11: a program that is not there, all hooks off.
  only(missing(edit(".cursor/hooks.json", "/bin/node", "/bni/node")), /^cursor: /);
  only(missing(edit(".claude/settings.json", '{"permissions"', '{"disableAllHooks":true,"permissions"')), /^claude: .*switches all hooks off/);
  only(missing({ ".claude/settings.local.json": '{"disableAllHooks":true}' }), /^claude: .*local.*switches all hooks off/);
  for (const text of [undefined, "{"]) only(missing({ ".agents/hooks.json": text }), /^agy: .*cannot be read/);
});

test("AC3 negative: a server entry, a Codex approval, a role or the checks that are not there are named", () => {
  only(missing({ ".mcp.json": undefined }), /^claude: \.mcp\.json does not start/);
  only(missing(edit(".codex/config.toml", "[mcp_servers.rheingold]", "[mcp_servers.other]")), /^codex: .*does not start/);
  only(missing({ ".mcp.json": servers.replace(ROOT, "/elsewhere") }), /^claude: \.mcp\.json does not start/);
  only(missing(edit(".codex/config.toml", "args = ", "args = []\n# args = ")), /^codex: .*does not start/);
  // The approvals of the tools after it do not count for it.
  only(missing(edit(".codex/config.toml", approve("gate_status"), approve("gate_status").replace("approval", "# approval"))), /gate_status has no approval_mode/);
  // Named, but nothing starts (review 1 F3); a comment behind a value changes nothing (F6).
  only(missing({ ".cursor/mcp.json": servers.replace("/bin/node", "/bin/echo") }), /^cursor: /);
  only(missing({ ".mcp.json": servers.replace('"command"', '"disabled":true,"command"') }), /^claude: /);
  only(missing(edit(".codex/config.toml", 'command = "/bin/node"', 'command = "/bin/echo"')), /^codex: /);
  for (const off of ["enabled = false", "enabled=false"]) only(missing(edit(".codex/config.toml", "args = ", `${off}\nargs = `)), /^codex: /);
  only(missing({ ".mcp.json": servers.replace("/bin/node", "/bni/node") }), /^claude: /);
  assert.deepEqual(missing(edit(".codex/config.toml", 'command = "', 'command="')), []);
  assert.deepEqual(missing(edit(".codex/config.toml", 'mode = "approve"', 'mode = "approve" # a reviewer')), []);
  only(missing({}, { gates: { roles: { ...roles, reviewer: [] }, checks } }), /names no reviewer/);
  only(missing({}, { gates: { roles } }), /names no repo/);
});

test("AC3 negative: the script ends with 1 and the list, and leaves nothing behind", { skip: "needs the private workspace" }, () => {
  const root = mkdtempSync(join(tmpdir(), "gat08-deploy-"));
  const out = spawnSync(process.execPath, ["--experimental-strip-types", script, root], { encoding: "utf8" });
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /incomplete, \d+ parts missing/);
  for (const host of ["claude", "codex", "cursor", "agy"]) assert.match(out.stdout, new RegExp(`- ${host}: .* cannot be read`));
  assert.deepEqual(readdirSync(root), []);
});

test("AC3 negative: only a server of this workspace is one, with its start", () => {
  const line = (pid: number, words: string) => ` ${pid} Wed Dec  2 09:04:05 2026     ${words}`;
  const ps = [line(41, `/bin/node --experimental-strip-types ${ROOT}/${SERVER}`), line(42, `/bin/node /elsewhere/${SERVER}`), line(43, `vi ${ROOT}/${SERVER} notes`), ""].join("\n");
  assert.deepEqual(serversOf(ps, `${ROOT}/${SERVER}`), [{ pid: 41, started: new Date(2026, 11, 2, 9, 4, 5).getTime() }]);
});

test("AC3 negative: a server that runs on the config of before is named by the script (review 1 F4, F5)", { skip: "needs the private workspace" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "gat08-server-"));
  const put = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
  for (const path of [SERVER, ".agents/packages/spawn/src/index.ts"]) put(path, "");
  put("rheingold.config.json", JSON.stringify({ gates: { roles: { ...roles, ux: [null] }, checks: { "repos/app": {} } } }));
  const check = () => spawnSync(process.execPath, ["--experimental-strip-types", script, root], { encoding: "utf8" }).stdout;
  // ps names whole seconds.
  await sleep(1100);
  const server = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)", join(root, SERVER)], { stdio: "ignore" });
  try {
    await sleep(1100);
    const before = check();
    assert.doesNotMatch(before, /- servers:/);
    assert.match(before, /names no ux\n- config: gates\.checks names no repo with a usable command/);
    put("rheingold.config.json", JSON.stringify({ gates: { roles, checks } }));
    const after = check();
    assert.match(after, new RegExp(`- servers: process ${server.pid} started before the last change`));
    assert.doesNotMatch(after, /- config:/);
  } finally {
    server.kill();
  }
});
