/*
 * ---metadata---
 * type: app-source
 * @description: Single hook entry for every host: claude, cursor, codex, agy, pings (global Warhammer 40k Pings), and git stages.
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isatty } from "node:tty";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createConfig } from "./infra/config.ts";
import { createAgyUsageStore, createCalendarBridge, createClock, createFs, createGit, createHasher, createLog, createPaths, createPinger, createFileAt, createTraceSink, runAgyUsage, startDetached, touchbarBase, workspaceRoot } from "./infra/index.ts";
import { agyUsageDue, agyUsageSnapshot } from "./features/touchbar/index.ts";
import { createEditSnapshot, fromAgy, isDuplicateRun, reply, runCodex, traceLine, type Phase } from "./hosts/index.ts";
import { blockedChars, noticeText, type AgentHost, type Ctx, type Host, type HostDeps, type Outcome, type Payload } from "./kernel/index.ts";
import { hookEngine, hookInfra } from "./plugins.ts";
import * as gitHooks from "./features/git-hooks/index.ts";
import { pingCategory, pingReply, pingScript, type PingHost } from "./features/pings/index.ts";
import { readFlags } from "./infra/config.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = workspaceRoot();
const [mode, ...args] = process.argv.slice(2);
const hostDeps = (): HostDeps => ({ paths: createPaths(root), snapshot: createEditSnapshot(createFs()), fileAt: createFileAt() });

/** The ordered rule engine over HOOK_RULES, built once per hook run (inside the fail-open try). */
function engine(host?: AgentHost, only?: string[]): (payload: Payload, phase?: Phase) => Outcome {
  const config = createConfig(root);
  const ctx: Ctx = { config, paths: createPaths(root), clock: createClock(), hash: createHasher(), log: createLog() };
  const io = hookInfra(ctx, { fs: createFs(), calendar: createCalendarBridge(), load: (file) => import(pathToFileURL(file).href) });

  return hookEngine(ctx, io, only, host);
}

/** The host reply; the failed checks of the event also go to stderr, once, because not every reply can carry them. */
function respond(host: Host, payload: Payload, outcome: Outcome): string {
  if (outcome.failed?.length) console.error(noticeText(outcome.failed));
  return reply(host, payload, outcome);
}

if (mode === "claude" || mode === "cursor" || mode === "codex") {
  let out = "";
  try {
    const payload = JSON.parse(readFileSync(0, "utf8") || "{}");
    if (mode === "codex") {
      // Codex shares the Claude wire format for replies.
      out = respond("claude", payload, runCodex(root, payload, hostDeps(), engine("codex")));
    } else {
      out = isDuplicateRun(mode as Host, payload) ? "" : respond(mode as Host, payload, engine(mode as Host)(payload));
    }
    createTraceSink()?.(traceLine(mode, payload, out, new Date()));
  } catch (error) {
    // A broken hook must never block work: report and allow.
    console.error(`rheingold hook error: ${error instanceof Error ? error.message : String(error)}`);
    out = mode === "cursor" ? "{}" : "";
  }
  if (out) {
    process.stdout.write(out);
  }
  process.exit(0);
}

if (mode === "agy") {
  // Antigravity hooks.json: full HOOK_RULES with strict protojson replies via reply("agy").
  // PreToolUse requires explicit decision: "allow" on fail-open (an empty {} denies the tool in agy).
  let fallback = "{}";
  let out = "{}";
  try {
    const raw = JSON.parse(readFileSync(0, "utf8") || "{}") as Record<string, unknown>;
    if (raw.hookEventName === "PreToolUse") {
      fallback = JSON.stringify({ decision: "allow" });
      out = fallback;
    }
    const payload = process.env.RHEINGOLD_AGY_USAGE_CHILD ? null : fromAgy(root, raw, hostDeps());
    if (payload) {
      const outcome = engine("agy")(payload);
      const userAbort = payload.hook_event_name === "Stop" && (raw.terminationReason === "USER_CANCELED" || raw.terminationReason === "ERROR");
      const answer = respond("agy", payload, outcome);
      out = userAbort ? "{}" : answer;
      createTraceSink()?.(traceLine(mode, payload, out, new Date()));
      // Plan usage for the bar's details: claimed before the detached refresh, at most every 120 s (Touchbar ADR 0010).
      const usage = createAgyUsageStore(touchbarBase());
      if (payload.hook_event_name === "Stop" && agyUsageDue(usage.lastClaim(), Date.now())) {
        usage.claim(Date.now());
        startDetached(fileURLToPath(import.meta.url), ["agy-usage"]);
      }
    }
  } catch (error) {
    console.error(`rheingold agy hook error: ${error instanceof Error ? error.message : String(error)}`);
    out = fallback;
  }
  process.stdout.write(out);
  process.exit(0);
}

if (mode === "agy-usage") {
  // Detached child of the agy mode: writes the snapshot only after a valid parse, so a failed run keeps the last good one.
  const snapshot = agyUsageSnapshot(runAgyUsage() ?? "", Date.now());
  if (snapshot) createAgyUsageStore(touchbarBase()).write(snapshot);
  process.exit(0);
}

if (mode === "pings") {
  // Warhammer 40k Pings from the global host hooks: sound only, no workspace rule runs here.
  const host = (args[0] ?? "claude") as PingHost;
  let out = host === "cursor" ? "{}" : "";
  try {
    const payload = JSON.parse(readFileSync(0, "utf8") || "{}");
    out = pingReply(host, payload);
    const category = pingCategory(host, payload, readFlags(process.env).child);
    if (category) {
      createPinger(pingScript(createPaths(root))).play(category);
    }
  } catch (error) {
    console.error(`rheingold pings error: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (out) {
    process.stdout.write(out);
  }
  process.exit(0);
}

if (mode === "git") {
  const [stage, repo = process.cwd()] = args;
  if (stage === "install") {
    for (const target of args.slice(1)) {
      // Node path from RHEINGOLD_NODE or the workspace config (same symlink as .mcp.json, so a node upgrade keeps hooks working).
      try {
        gitHooks.installGitHooks(createGit(), target, createConfig(root).node, join(here, "hook.ts"));
        console.log(`installed: ${target}`);
      } catch (error) {
        console.error(`not installed: ${target}\n${(error instanceof Error ? error.message : String(error)).replace(/^/gm, "  - ")}`);
        process.exitCode = 1;
      }
    }
    process.exit();
  }
  // Never process.stdin here: touching it makes the input non-blocking, and reading refs that are not there yet then fails.
  const fs = createFs();
  const deps: gitHooks.GitHooksDeps = { git: createGit(), paths: createPaths(repo), exists: (path) => fs.exists(path), blocked: blockedChars(createConfig(root).blockedChars) };
  const errors = stage === "pre-commit" ? gitHooks.preCommit(deps, repo) : stage === "pre-push" ? gitHooks.prePush(deps, repo, isatty(0) ? undefined : readFileSync(0, "utf8"), args[2]) : [`Unknown git stage: ${stage}`];
  if (errors.length > 0) {
    console.error(`[${stage}] blocked:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
    process.exit(1);
  }
  process.exit(0);
}

console.error("Usage: hook.ts claude|cursor|codex|agy|agy-usage|pings <host> < payload  |  hook.ts git pre-commit|pre-push [repo]  |  hook.ts git install <repo...>");
process.exit(1);
