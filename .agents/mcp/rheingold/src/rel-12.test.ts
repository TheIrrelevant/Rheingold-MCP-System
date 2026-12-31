/*
 * ---metadata---
 * type: test
 * @description: REL-12 (step file docs/active/rheingold/agent-reliability/agent-reliability-12.md), AC1 and AC2: install.sh of the warhammer-40k-pings package takes and gives only its own hook commands. Runs a copy of the real script with a temporary HOME, a stub player and a download stub that fails; the settings of this machine are never touched. REL12_INSTALLER points to another install.sh.
 * @depends: .agents/packages/warhammer-40k-pings/install.sh
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const INSTALLER = process.env.REL12_INSTALLER ?? join(dirname(fileURLToPath(import.meta.url)), "../../../packages/warhammer-40k-pings/install.sh");
const base = mkdtempSync(join(tmpdir(), "rel12-"));
after(() => rmSync(base, { recursive: true, force: true }));

const pkg = join(base, ".agents/packages/warhammer-40k-pings");
mkdirSync(pkg, { recursive: true });
mkdirSync(join(base, ".agents/mcp/rheingold/src"), { recursive: true });
copyFileSync(INSTALLER, join(pkg, "install.sh"));
writeFileSync(join(pkg, "ping.sh"), "#!/bin/sh\nexit 0\n");
writeFileSync(join(pkg, "fetch-pack.sh"), "#!/bin/sh\necho 'a test must not download' >&2\nexit 9\n");

const FILES = { claude: ".claude/settings.json", codex: ".codex/hooks.json", cursor: ".cursor/hooks.json" };
type Host = keyof typeof FILES;

/** A home with every host folder and the given settings: text as it is, anything else as JSON. */
function home(files: Partial<Record<Host, unknown>> = {}, folders = [".claude", ".codex", ".cursor"]) {
  const root = mkdtempSync(join(base, "home-"));
  for (const folder of [...folders, "pings"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "pings/pack"), "x");
  const path = (host: Host) => join(root, FILES[host]);
  for (const [host, body] of Object.entries(files)) writeFileSync(path(host as Host), typeof body === "string" ? body : JSON.stringify(body));
  const run = (args: string[] = [], node = "/new/node") => {
    const env = { HOME: root, PATH: process.env.PATH, RHEINGOLD_PINGS_HOME: join(root, "pings"), RHEINGOLD_NODE: node };
    const { status, stderr, stdout } = spawnSync("sh", [join(pkg, "install.sh"), ...args], { env, encoding: "utf8", timeout: 30_000 });
    return { status, stderr, stdout };
  };
  const text = (host: Host) => readFileSync(path(host), "utf8");
  return { root, path, run, text, json: (host: Host) => JSON.parse(text(host)), backup: (host: Host) => `${path(host)}.w40k-backup` };
}

const OLD = (host: string) => `"/old/node" --experimental-strip-types "/old place/src/hook.ts" pings ${host}`;
const own = (host: string) => new RegExp(`^"/new/node" --experimental-strip-types "[^"]*/hook\\.ts" pings ${host}$`);
const cmd = (command: string, more: object = {}) => ({ type: "command", command, ...more });
const commands = (groups: Array<{ hooks: Array<{ command: string }> }>) => groups.map((group) => group.hooks.map(({ command }) => (own("(claude|codex)").test(command) ? "PING" : command)));
const mixed = (host: string) => ({
  model: "x",
  hooks: {
    Stop: [{ hooks: [cmd("first")] }, { matcher: "m", note: 1, hooks: [cmd("a"), cmd(OLD(host), { timeout: 3 }), cmd("b")] }, { hooks: [cmd("last")] }],
    PreToolUse: [{ matcher: "Bash", hooks: [cmd("guard")] }, { matcher: "Edit", hooks: [] }]
  }
});

for (const host of ["claude", "codex"] as const) {
  test(`AC1: mixed Claude or Codex group -> unrelated command survives reinstall (${host})`, () => {
    const at = home({ [host]: mixed(host) });
    assert.equal(at.run().status, 0);
    const { hooks, model } = at.json(host);
    assert.equal(model, "x");
    assert.deepEqual(commands(hooks.Stop), [["first"], ["a", "PING", "b"], ["last"]]);
    assert.deepEqual([hooks.Stop[1].matcher, hooks.Stop[1].note, hooks.Stop[1].hooks[1].timeout], ["m", 1, 3]);
    assert.deepEqual(hooks.PreToolUse, mixed(host).hooks.PreToolUse);
  });

  test(`AC1: shared matcher -> never remove entire nonempty group (${host})`, () => {
    const at = home({ [host]: mixed(host) });
    assert.equal(at.run(["--uninstall"]).status, 0);
    const want = mixed(host);
    want.hooks.Stop[1].hooks.splice(1, 1);
    assert.deepEqual(at.json(host), want);
  });
}

test("AC1: Cursor keeps the other entries of an event and their order", () => {
  const at = home({ cursor: { version: 1, hooks: { stop: [{ command: "a" }, { command: OLD("cursor") }, { command: "b" }], afterFileEdit: [{ command: "c" }] } } });
  at.run();
  const { hooks } = at.json("cursor");
  assert.deepEqual(hooks.stop.map(({ command }: { command: string }) => (own("cursor").test(command) ? "PING" : command)), ["a", "PING", "b"]);
  at.run(["--uninstall"]);
  assert.deepEqual(at.json("cursor"), { version: 1, hooks: { stop: [{ command: "a" }, { command: "b" }], afterFileEdit: [{ command: "c" }] } });
});

test("AC1: only the whole command in the installer's form is ours", () => {
  const foreign = [`say done && ${OLD("claude")}`, `${OLD("claude")} && mine`, "echo hook.ts pings claude", "cat /x/warhammer-40k-pings/ping.sh | wc", "/x/my-warhammer-40k-pings/ping.sh", "sh -c 'x; /x/warhammer-40k-pings/ping.sh stop'", '"/x/a" "/x/warhammer-40k-pings/ping.sh"'];
  const ours = [OLD("claude"), "/x/warhammer-40k-pings/ping.sh task.complete", '"/a b/warhammer-40k-pings/ping.sh" task.complete', "'/a b/warhammer-40k-pings/ping.sh' stop", '"/the user\'s Tools/warhammer-40k-pings/ping.sh" stop', "sh /x/warhammer-40k-pings/ping.sh"];
  const at = home({ claude: { hooks: { Stop: [{ hooks: [...foreign, ...ours].map((command) => cmd(command)) }] } } });
  at.run(["--uninstall"]);
  assert.deepEqual(commands(at.json("claude").hooks.Stop), [foreign]);
});

test("AC2: two installs in a temporary home -> one owned command per intended event", () => {
  const at = home({ claude: { v: 1, hooks: { Stop: [{ hooks: [cmd(OLD("claude"))] }, { hooks: [cmd(OLD("claude")), cmd("mine")] }], PostToolUse: [{ hooks: [cmd(OLD("claude"))] }] } } });
  assert.equal(at.run().status, 0);
  const first = [at.text("claude"), at.text("codex"), at.text("cursor"), readFileSync(at.backup("claude"), "utf8")];
  const again = at.run();
  assert.deepEqual([at.text("claude"), at.text("codex"), at.text("cursor"), readFileSync(at.backup("claude"), "utf8")], first);
  assert.match(again.stdout, /claude: up to date/);
  const { hooks } = at.json("claude");
  assert.deepEqual(Object.keys(hooks).sort(), ["Notification", "PreCompact", "SessionEnd", "SessionStart", "Stop", "UserPromptSubmit"]);
  assert.deepEqual(commands(hooks.Stop), [["PING"], ["mine"]]);
  assert.equal(hooks.Notification[0].matcher, "permission_prompt");
  assert.deepEqual(Object.values(at.json("codex").hooks).map((groups) => commands(groups as never)), Array(6).fill([["PING"]]));
  assert.ok(at.json("codex").hooks.PermissionRequest);
  assert.deepEqual(Object.keys(at.json("cursor").hooks), ["sessionStart", "beforeSubmitPrompt", "stop", "preCompact", "sessionEnd"]);
});

test("AC2: install and uninstall give the same settings again, letters and empty entries included", () => {
  const before = { note: "gr\u00fcn \u2713", hooks: { PreToolUse: [], PostToolUse: [{ matcher: "Bash", hooks: [] }], Stop: [{ hooks: [cmd("mine")] }] } };
  const at = home({ claude: before });
  at.run();
  assert.ok(at.text("claude").includes("gr\u00fcn \u2713"));
  at.run(["--uninstall"]);
  assert.deepEqual(at.json("claude"), before);
  const clean = home({ claude: before });
  clean.run(["--uninstall"]);
  assert.equal(clean.text("claude"), JSON.stringify(before));
  assert.ok(!existsSync(clean.backup("claude")) && !existsSync(clean.path("codex")));
});

for (const [what, broken] of [["broken JSON", '{"hooks": {'], ["empty file", ""], ["a list", "[]"], ["hooks is a list", '{"hooks":[]}'], ["event is no list", '{"hooks":{"Stop":{"hooks":[]}}}'], ["group without a list", '{"hooks":{"Stop":[{"hooks":{}}]}}'], ["group is text", '{"hooks":{"Stop":["x"]}}'], ["command is text", '{"hooks":{"Stop":[{"hooks":["x"]}]}}']]) {
  test(`AC2: invalid config (${what}) -> no replacement and recovery copy retained`, () => {
    const at = home({ claude: { v: 1 }, codex: broken });
    writeFileSync(at.backup("codex"), "GOOD COPY");
    for (const args of [[], ["--uninstall"]]) {
      const { status, stderr } = at.run(args);
      assert.equal(status, 1);
      assert.match(stderr, /codex: SKIPPED/);
      assert.deepEqual([at.text("codex"), readFileSync(at.backup("codex"), "utf8")], [broken, "GOOD COPY"]);
      assert.equal("hooks" in at.json("claude"), args.length === 0);
    }
  });
}

test("AC2: a link and the mode are kept, the backup is the state before, nothing is left behind", () => {
  const at = home({ claude: "{}" });
  const real = join(at.root, "dotfiles.json");
  writeFileSync(real, '{"v":1}');
  chmodSync(real, 0o640);
  rmSync(at.path("claude"));
  symlinkSync(real, at.path("claude"));
  assert.equal(at.run().status, 0);
  assert.ok(lstatSync(at.path("claude")).isSymbolicLink());
  assert.equal(statSync(real).mode & 0o777, 0o640);
  assert.equal(statSync(at.backup("claude")).mode & 0o777, 0o640);
  assert.equal(readFileSync(at.backup("claude"), "utf8"), '{"v":1}');
  assert.deepEqual([...readdirSync(at.root), ...readdirSync(join(at.root, ".claude"))].filter((name) => name.startsWith(".w40k-")), []);
});

test("AC2: a file that cannot be written stays whole; a host that is not there is skipped", { skip: process.getuid?.() === 0 }, () => {
  const at = home({ claude: { v: 1 } });
  chmodSync(join(at.root, ".claude"), 0o500);
  const { status, stderr } = at.run();
  chmodSync(join(at.root, ".claude"), 0o700);
  assert.deepEqual([status, at.text("claude")], [1, '{"v":1}']);
  assert.match(stderr, /claude: SKIPPED/);
  assert.ok(at.json("cursor").hooks.stop);
  const blocked = home({ claude: { v: 1 } });
  mkdirSync(blocked.backup("claude"));
  assert.equal(blocked.run().status, 1);
  assert.deepEqual([blocked.text("claude"), readdirSync(join(blocked.root, ".claude")).length], ['{"v":1}', 2]);
  const linked = home({ claude: "{}" });
  mkdirSync(join(linked.root, "locked"));
  writeFileSync(join(linked.root, "locked/s.json"), '{"v":2}');
  rmSync(linked.path("claude"));
  symlinkSync(join(linked.root, "locked/s.json"), linked.path("claude"));
  writeFileSync(linked.backup("claude"), "GOOD COPY");
  chmodSync(join(linked.root, "locked"), 0o500);
  assert.equal(linked.run().status, 1);
  chmodSync(join(linked.root, "locked"), 0o700);
  assert.deepEqual([linked.text("claude"), readFileSync(linked.backup("claude"), "utf8")], ['{"v":2}', "GOOD COPY"]);
  const few = home({}, [".cursor"]);
  assert.equal(few.run().status, 0);
  assert.ok(existsSync(few.path("cursor")) && !existsSync(join(few.root, ".claude")) && !existsSync(join(few.root, ".codex")));
});
