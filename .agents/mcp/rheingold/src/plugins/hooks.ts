/*
 * ---metadata---
 * type: app-source
 * @description: Hook plugin list of the rheingold runtime (ADR 0004, split from plugins.ts in 12d): HOOK_RULES in execution order, one line per rule (// plugin:<id>), the shared hook wiring, hookInfra, the guarded rule builder and hookEngine.
 * @layer: entry
 * @depends: kernel/plugin.ts, kernel/hook-rule.ts, hosts/index.ts, infra/index.ts, features/<name>/index.ts
 * last-updated: 2026-12-25
 * last-model: claude-opus-5-6
 * last-change: hookRules serves the coverage check only, session_begin no longer sends it
 */
import { randomUUID } from "node:crypto";
import { baseName, blockedChars, scopeTemp, contentNamePattern, type AgentHost, contentPathPattern, modeNames, type Ctx, type HookInfra, type HookRule, type Infra, type Outcome, type Payload, type PluginFactory } from "../kernel/index.ts";
import { createEditSnapshot, runHook, sessionOf, type Phase } from "../hosts/index.ts";
import { CONFIG_FILE } from "../infra/config.ts";
import { createAppStarter, createGit, createTempStore, createTouchbarStore, createTranscript, createUsageSnapshot, defaultUsagePath, lastBootAt, processAlive, touchbarBase, touchbarOrigin, userHome } from "../infra/index.ts";
import { gatesHook } from "./gates.ts";
import { withNotices } from "./notices.ts";
import * as advisor from "../features/advisor-budget/index.ts";
import * as arch from "../features/arch/index.ts";
import * as experience from "../features/experience/index.ts";
import * as gates from "../features/gates/index.ts";
import * as generate from "../features/generate/index.ts";
import * as band from "../features/content-band/index.ts";
import * as fileRules from "../features/file-rules/index.ts";
import * as handoff from "../features/handoff/index.ts";
import * as processGuard from "../features/process-guard/index.ts";
import * as profileLock from "../features/profile-lock/index.ts";
import * as session from "../features/session/index.ts";
import * as spawn from "../features/spawn/index.ts";
import * as touchbar from "../features/touchbar/index.ts";
import * as vault from "../features/vault/index.ts";
import * as workspace from "../features/workspace/index.ts";

/** Hook rule wiring: one session store per process, persona check, file text and gate deps shared by several rules. */
const hook = (ctx: Ctx, io: HookInfra) => {
  const store = session.createSessionStore(io.temp, ctx.log);
  const personaExists = session.createPersonaExists(io.fs, ctx.paths);
  const notes = handoff.createHandoffStore(io.fs, ctx.paths);
  const lessons = experience.createExperienceStore(io.fs, ctx.paths);
  /** The file `experience_add` made of a lesson, by the words it writes. */
  const lessonOf = (project: string, lesson: string) => {
    const file = lessons.files().find((path) => [` lesson for ${project}.\n`, `\n- ${lesson}\n`].every((words) => lessons.read(path).includes(words)));
    return file && lessons.relative(file);
  };
  const files = fileRules.createFileText(io.fs);
  const applyEdit = (path: string, oldText: string, newText: string, all: boolean) => fileRules.applyEdit(files, path, oldText, newText, all);
  const gate: session.GateDeps = { session: store, marker: session.createChildMarker(ctx.config.flags.child), personaExists, personasNamed: session.createPersonasNamed(io.fs, ctx.paths), userName: ctx.config.userName, folder: baseName(ctx.paths.root), child: ctx.config.flags.child };
  const print = (path: string, cheap: boolean) => {
    const found = io.fs.stat(path);
    return found && (cheap || !found.isFile || found.size > 2_000_000 ? `~${found.size}:${found.mtimeMs}` : io.fs.digest(path)?.slice(0, 16));
  };
  const end: session.EndDeps = { session: store, git: io.git, paths: ctx.paths, exists: (path) => io.fs.exists(path), print, lessonOf, noteOf: (...note) => handoff.noteBy(notes, ...note), now: () => ctx.clock.now().getTime(), userName: ctx.config.userName };
  return { store, personaExists, files, applyEdit, gate, end, snapshot: createEditSnapshot(io.fs) };
};

export const HOOK_RULES: PluginFactory<HookRule, HookInfra>[] = [
  (ctx, io) => session.sessionGateRule(hook(ctx, io).gate), // plugin:session-gate
  gatesHook, // plugin:gates
  (ctx, io) => session.sessionFlowRule(hook(ctx, io).gate, hook(ctx, io).end), // plugin:session-flow
  () => processGuard.processGuardRule(), // plugin:process-guard
  (ctx, io) =>
    fileRules.fileRulesRule({ paths: ctx.paths, snapshot: hook(ctx, io).snapshot, files: hook(ctx, io).files, seen: fileRules.createSeenList(io.temp), blocked: blockedChars(ctx.config.blockedChars) }), // plugin:file-rules
  (ctx, io) =>
    vault.vaultRule({ paths: ctx.paths, tree: vault.createVaultTree(io.fs), names: vault.vaultNames(ctx.config.layout) }, () => ctx.clock.now().toISOString().slice(0, 10)), // plugin:vault
  (ctx, io) => arch.archRule({ session: hook(ctx, io).store, snapshot: hook(ctx, io).snapshot, paths: ctx.paths, tree: arch.createArchTree(io.fs, ctx.paths), checker: arch.createArchChecker(io.fs, ctx.paths), userName: ctx.config.userName, shellMade: shellMade(ctx, io) }), // plugin:arch
  (ctx, io) => generate.generateGateRule({ session: hook(ctx, io).store, userName: ctx.config.userName }), // plugin:generate-gate
  (ctx, io) => profileLock.profileLockRule({ paths: ctx.paths, lock: { dir: ctx.config.layout.profile, userName: ctx.config.userName }, session: hook(ctx, io).store }), // plugin:profile-lock
  (ctx, io) =>
    advisor.advisorBudgetRule(io.transcript, {
      limit: ctx.config.flags.advisorMaxContext ?? advisor.DEFAULT_LIMIT,
      advisorName: ctx.config.advisorName,
      userName: ctx.config.userName
    }), // plugin:advisor-budget
  (ctx, io) => {
    const h = hook(ctx, io);
    return band.contentBandRule({
      paths: ctx.paths,
      snapshot: h.snapshot,
      session: h.store,
      roles: ctx.config.band,
      lead: modeNames(ctx.config).agency,
      userName: ctx.config.userName,
      contentFile: contentPathPattern(ctx.config.layout),
      contentName: contentNamePattern(ctx.config.layout),
      files: band.createContentFiles(io.fs, ctx.paths, ctx.config.layout, contentPathPattern(ctx.config.layout)),
      print: (text) => ctx.hash.sha1(text),
      now: () => ctx.clock.now().getTime(),
      personaExists: h.personaExists,
      applyEdit: h.applyEdit
    });
  }, // plugin:content-band
  (ctx, io) => {
    const { userName, layout } = ctx.config;
    const log = spawn.createSpawnLog(io.fs, ctx.paths, layout.spawnLog, ctx.log);
    return spawn.spawnBudgetRule({ names: { userName, knowledge: layout.knowledge }, usage: io.usage, transcript: io.transcript, session: hook(ctx, io).store, log }, ctx.clock);
  }, // plugin:spawn-budget
  (ctx, io) =>
    spawn.spawnGuardRule(
      { session: hook(ctx, io).store, child: ctx.config.flags.child, paths: ctx.paths, table: ctx.paths.join(ctx.paths.root, ".agents", spawn.ROUTE_FILE), routes: spawn.createRouteSource(io.fs, ctx.paths), switchLog: spawn.createRouteSwitchLog(io.fs, ctx.paths, ctx.log) },
      ctx.clock
    ), // plugin:spawn-guard
  (ctx, io) => session.configWarningRule(ctx.config.warning, ctx.config.broken ? brokenConfig(ctx, io) : undefined), // plugin:config-warning
  (ctx) => touchbar.touchbarRule(touchbarDeps(ctx)) // plugin:touchbar
];

/** What the arch rule asks of a shell line, by the reader of the gates feature; only what lands in the workspace. */
const shellMade = ({ paths }: Ctx, { fs, git }: HookInfra): arch.ArchRuleDeps["shellMade"] => {
  const places = gates.createPlaces(fs, git, paths);
  const all = (words: readonly string[]) => words.flatMap(places.matches);
  const inside = (path: string) => !places.spot(path).startsWith("..");
  return (command, cwd) => {
    const made = gates.shellChanges(paths, command, cwd);
    const patches = made.patches.filter(({ folder }) => inside(folder)).map((patch) => ({ made: patch.made || patch.files.some((file) => !places.matches(file).every(places.exists)), names: places.patched(patch), text: patch.files.map((file) => fs.read(file) ?? "").join("\n") }));
    return { written: all(made.write).filter(inside), removed: made.remove, copies: made.copies.map(({ from, to }) => ({ from: all(from), to: to.filter(inside) })), patches };
  };
};

/** What the config guard needs: a word given to a command nobody knows counts when it names something that is there. */
const brokenConfig = ({ config, paths }: Ctx, { fs }: HookInfra): session.BrokenConfig => ({
  paths,
  file: CONFIG_FILE,
  fault: config.warning ?? "",
  shellWrites: (command, cwd) => {
    const made = gates.shellChanges(paths, command, cwd);
    return { written: [...made.write, ...made.below, ...[...made.given, ...made.other].filter((path) => fs.exists(path))], removed: made.remove };
  }
});

/**
 * Touchbar wiring (ADR 0015): records under ~/.rheingold/touchbar (env RHEINGOLD_TOUCHBAR_DIR for tests); the bar bundle from
 * env RHEINGOLD_TOUCHBAR_APP, else the repo build (an empty value starts nothing); no starter in spawned children.
 */
function touchbarDeps(ctx: Ctx): touchbar.TouchbarDeps {
  const base = touchbarBase();
  const raw = createTouchbarStore(base);
  const store: touchbar.TouchbarStore = { ...raw, read: (name) => raw.read(name) as touchbar.TouchbarRecord | undefined };
  const child = Boolean(process.env.RHEINGOLD_CHILD);
  const bundle = process.env.RHEINGOLD_TOUCHBAR_APP ?? ctx.paths.resolve(ctx.paths.root, ".agents/packages/touchbar-rheingold/build/Touchbar Rheingold.app");
  return {
    store,
    starter: child || bundle === "" ? undefined : createAppStarter(bundle, base),
    now: () => ctx.clock.now().getTime(),
    child,
    origin: () => touchbarOrigin(),
    home: userHome(),
    bootAt: lastBootAt,
    alive: processAlive
  };
}

/** The hook-only ports on top of Infra: session temp store, git, transcripts, the usage snapshot (Config flag or default path). */
export function hookInfra(ctx: Ctx, io: Infra): HookInfra {
  const usage = createUsageSnapshot(ctx.config.flags.usageFile ?? defaultUsagePath());
  return { ...io, temp: createTempStore(), git: createGit(), transcript: createTranscript(), usage };
}

/** Id and description of every hook rule in execution order (scripts/gate-coverage.ts). */
export const hookRules = (ctx: Ctx, io: HookInfra) => buildRules(ctx, io).map(({ id, description }) => ({ id, description }));

/** The ordered rule engine over HOOK_RULES (or only the rules named in `only`, in list order). */
function buildRules(ctx: Ctx, io: HookInfra): HookRule[] {
  const rules: HookRule[] = [];
  for (const [index, factory] of HOOK_RULES.entries()) {
    // A rule whose wiring throws is left out and reported; the others still run (ADR 0005).
    try {
      rules.push(factory(ctx, io));
    } catch (error) {
      ctx.log.error(`rheingold hook rule could not be built and was skipped: ${error instanceof Error ? error.message : String(error)}`, `rule number ${index + 1}`);
    }
  }
  return rules;
}

/** Session state is keyed by host and exact id; failures become the outcome's notice (GAT-01b). */
export function hookEngine(base: Ctx, infra: HookInfra, only?: string[], host?: AgentHost): (payload: Payload, phase?: Phase) => Outcome {
  return withNotices(base.log, (log) => {
    const ctx = { ...base, log };
    const io = { ...infra, temp: scopeTemp(infra.temp, base.hash, host) };
    const active = buildRules(ctx, io).filter((rule) => !only || only.includes(rule.id));
    const { store, applyEdit } = hook(ctx, io);
    return (payload, phase) => {
      if (/^(userpromptsubmit|beforesubmitprompt)$/i.test(payload.hook_event_name ?? "")) {
        try {
          store.beginTurn(sessionOf(payload), randomUUID());
        } catch (error) {
          log.error(`the new prompt could not be marked, a permission of the last one may still be open: ${error instanceof Error ? error.message : String(error)}`, "session state");
        }
      }
      return runHook(active, { paths: ctx.paths, session: store, applyEdit, log }, payload, host, phase);
    };
  });
}
