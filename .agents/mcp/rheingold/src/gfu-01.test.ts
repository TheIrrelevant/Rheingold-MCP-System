/*
 * ---metadata---
 * type: test
 * @description: GFU-01: Cursor and Antigravity sessions are told under which name their host lists the rheingold server (AC1, AC2); every rule judges a tool under a listed name as the plain one, a server of another workspace keeps its name (AC3, AC4); the hook list says what is open before a persona (AC5). Fixture workspaces only.
 * @layer: test
 * @depends: plugins.ts, infra/index.ts, infra/config.ts, features/session/index.ts, hosts/index.ts, kernel/index.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { protocol } from "./features/session/index.ts";
import { reply, runHook } from "./hosts/index.ts";
import { createConfig } from "./infra/config.ts";
import { createCalendarBridge, createClock, createFs, createHasher, createLog, createPaths } from "./infra/index.ts";
import { plainTool, type AgentHost, type Outcome, type ToolEvent } from "./kernel/index.ts";
import { hookEngine, hookInfra } from "./plugins.ts";

// The live rules write a Touchbar record per session: into a folder of this test, never the one the bar reads, and no bar is started.
process.env.RHEINGOLD_TOUCHBAR_DIR = mkdtempSync(join(tmpdir(), "gfu01-bar-"));
process.env.RHEINGOLD_TOUCHBAR_APP = "";

const HOSTS: readonly AgentHost[] = ["claude", "codex", "cursor", "agy"];
const NAMES: Partial<Record<AgentHost, string>> = { cursor: '"project-0-Work-rheingold" (the number can differ)' };
const WAIT = "It is still connecting: wait a few seconds and look again";
/** The print of protocol("Kim") before GFU-01. */
const PLAIN = "27073f2d9de4a6244be113132cb555bce203588bf2dc0cb9c0bde3da24c2dd65";

/** All live rules on a workspace folder of this name, as one session of `host`; `failed` holds the rules that threw. */
function place(host: AgentHost, name = "Work") {
  const root = join(mkdtempSync(join(tmpdir(), "gfu01-")), name);
  mkdirSync(join(root, ".agents/personas/engineer"), { recursive: true });
  writeFileSync(join(root, ".agents/personas/engineer/identity.md"), "# engineer\n");
  const failed: string[] = [];
  const ctx = { config: createConfig(root, {}), paths: createPaths(root), clock: createClock(), hash: createHasher(), log: createLog((line) => void failed.push(line)) };
  const run = hookEngine(ctx, hookInfra(ctx, { fs: createFs(), calendar: createCalendarBridge({ disabled: true }), load: (file) => import(file) }), undefined, host);
  const session_id = `gfu01-${randomUUID()}`;
  const text = (out: Outcome) => (out.kind === "context" ? out.text ?? "" : out.kind);
  const start = { hook_event_name: "SessionStart", session_id };
  return {
    failed,
    start: () => text(run(start)),
    shown: () => reply(host, start, run(start)),
    prompt: (prompt: string) => text(run({ hook_event_name: "UserPromptSubmit", session_id, prompt })),
    tool: (tool_name: string, tool_input: Record<string, unknown> = {}) => {
      const out = run({ hook_event_name: "PreToolUse", session_id, cwd: root, tool_name, tool_input });
      return out.kind !== "verdict" ? out.kind : out.verdict.allow ? "allowed" : out.verdict.reason ?? "";
    }
  };
}

test("AC1: the protocol names the server of the host", () => {
  for (const host of HOSTS) {
    const w = place(host);
    const user = createConfig("/nowhere", {}).userName;
    for (const said of [w.start(), w.prompt("fix the bug")]) {
      const name = NAMES[host];
      if (!name) assert.ok(said.includes(protocol(user)), `${host}: the text of before`);
      else assert.ok(said.includes(`listed as ${name}. Not in the list? ${WAIT}`), `${host}: ${said}`);
    }
  }
  assert.equal(createHash("sha256").update(protocol("Kim")).digest("hex"), PLAIN, "the text without a host changes only on purpose");
  // Cursor shows an agent the text of the session start, not that of a prompt.
  assert.match(JSON.parse(place("cursor").shown()).additional_context, /project-0-Work-rheingold/);
});

test("AC2: the refusal names the server of the host", () => {
  const plain = "Session protocol first. Bash is blocked until a persona is selected: call session_begin, ask the user for a persona, then call persona_select.";
  for (const host of HOSTS) {
    const said = place(host).tool("Bash", { command: "ls" });
    if (!NAMES[host]) assert.equal(said, plain, host);
    else assert.ok(said.startsWith(plain) && said.includes(`listed as ${NAMES[host]}`) && said.includes(WAIT), `${host}: ${said}`);
  }
});

test("AC3: a listed name is its plain name", () => {
  const CASES: Array<[server: string, tool: string, input: Record<string, unknown>, refused: RegExp | undefined]> = [
    ["rheingold", "gate_status", { task: "EDT-06" }, undefined],
    ["rheingold", "spawn_status", {}, undefined],
    ["krea-ai", "list_models", {}, undefined],
    ["krea-ai", "generate_image", { prompt: "x" }, /go generate/],
    ["blender", "generate_3d", {}, /go generate/],
    ["rheingold", "comfy_generate", {}, /go generate/],
    ["rheingold", "gate_open", { task: "EDT-06", session: "another" }, /gate_open needs this session's own id/]
  ];
  for (const host of HOSTS) {
    const w = place(host);
    assert.equal(w.tool("mcp__rheingold__session_begin", { provider: "claude", model: "m" }), "allowed");
    w.prompt("engineer");
    for (const [server, tool, input, refused] of CASES) {
      const plain = w.tool(`mcp__${server}__${tool}`, input);
      if (refused) assert.match(plain, refused, tool);
      else assert.equal(plain, "allowed", tool);
      for (const listed of [`project-0-Work-${server}`, `project-12-Work-${server}`, `rheingold_${server}`]) assert.equal(w.tool(`mcp__${listed}__${tool}`, input), plain, `${host}: ${listed} ${tool}`);
    }
    assert.deepEqual(w.failed, []);
  }
});

test("AC3: a rule finds the plain name in the payload too", () => {
  const seen: unknown[] = [];
  const rule = { id: "probe", description: "", onPreTool: (ev: ToolEvent) => void seen.push(ev.tool, ev.payload.tool_name) };
  const paths = createPaths("/w/Work");
  runHook([rule], { paths, session: { read: () => ({}), patch: () => undefined } as never, applyEdit: () => undefined, log: { error: () => undefined } }, { hook_event_name: "PreToolUse", tool_name: "mcp__project-0-Work-krea-ai__list_models" }, "cursor");
  assert.deepEqual(seen, ["mcp__krea-ai__list_models", "mcp__krea-ai__list_models"]);
});

test("AC4: another server keeps its name", () => {
  const same = ["mcp__rheingold__gate_open", "MCP:gate_open", "Bash", "Write", "", "mcp__", "mcp__project-0-Other-rheingold__gate_open", "mcp__other_rheingold__gate_open", "mcp__project-0-Work-rheingold", "mcp__project-0-Work-__gate_open", "mcp__my-project-0-Work-rheingold__gate_open", "mcp__project-x-Work-rheingold__gate_open", "mcp__rheingold__dw_git__session_begin", "mcp__rheingold_rheingold__dw_git__session_begin", "mcp__rheingold___session_begin", "mcp__rheingold___gate_open", "mcp__rheingold_9__gate_open", "mcp__rheingold_0-1__gate_open", "mcp__rheingold_-krea__gate_open", "mcp__rheingold_Krea__gate_open", "mcp__rheingold_krea-ai__a b", "mcp__rheingold_krea-ai__a\n"];
  for (const name of same) assert.equal(plainTool(name, "Work"), name);
  assert.equal(plainTool("mcp__project-0-Work-krea-ai__generate_image", "Work"), "mcp__krea-ai__generate_image");
  assert.equal(plainTool("mcp__project-0-A-B-rheingold__gate_open", "A-B"), "mcp__rheingold__gate_open");
  assert.equal(plainTool("mcp__project-0--rheingold__gate_open", ""), "mcp__rheingold__gate_open");
  // Review, B1: refused as a gate tool as before.
  const strange = place("claude");
  strange.prompt("engineer");
  assert.match(strange.tool("mcp__rheingold_9__gate_open", { session: "another" }), /no model on record/);
  for (const odd of [5, { a: 1 }, ["mcp__rheingold_x__y"], true]) assert.equal(plainTool(odd as never, "Work"), odd);
  const from = performance.now();
  plainTool(`mcp__${"__".repeat(200000)}\n`, "Work");
  assert.ok(performance.now() - from < 500, "a long name is read in one pass");
  // A folder whose name would be a broken pattern: no rule throws, the tool is judged.
  for (const folder of ["Work [a", "Work (b", "a+*"]) {
    const w = place("cursor", folder);
    w.prompt("engineer");
    assert.match(w.tool(`mcp__project-0-${folder}-krea-ai__generate_image`), /go generate/, folder);
    assert.deepEqual(w.failed, []);
  }
});
