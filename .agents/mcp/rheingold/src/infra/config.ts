/*
 * ---metadata---
 * type: app-source
 * @description: Config adapter (ADR 0006): neutral defaults (the public copy's layout, "the user", nothing blocked), the workspace rheingold.config.json merged over them, F8 env flags read once. Never throws: a missing config in a workspace with .agents/personas or a broken file yields defaults plus a warning.
 * @layer: infra
 * @depends: node:fs, node:path, kernel/layout.ts, kernel/ports.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: gates.architecture (GRL-01)
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeLayout, type Config, type ConfigFlags, type Layout, type RepoCheck } from "../kernel/index.ts";

export const CONFIG_FILE = "rheingold.config.json";

/** The public copy's layout (rheingold.config.example.json); personal folder names come only from the workspace config. */
export const DEFAULT_LAYOUT: Layout = {
  knowledge: "knowledge",
  profile: "knowledge/profile",
  ideas: "knowledge/ideas",
  research: "knowledge/research",
  agency: "agency",
  brand: { guideline: "guideline", strategy: "strategy", content: "content", reports: "reports", archive: "archive" },
  contentFile: "<YYYY-MM>/<YYYY-MM>.md",
  archiveName: "<YYYY>/<Month>/<YYYY-MM-DD>-<kind>",
  reportName: "<YYYY-MM-DD>-report.md",
  ideaTags: 5,
  spawnLog: "logs/spawn-log.md",
  spawnStop: "logs/spawn-stop.md",
  index: {
    "knowledge/profile": "Facts about the user. Locked (profile lock).",
    "knowledge/ideas": "One idea per file, README style, with tags.",
    "knowledge/research": "Business ideas and claims, fact-checked, with a business model and a plan.",
    agency: "Brands as <platform>/<brand>/ with guideline, strategy, content, reports and archive."
  }
};

type Env = Record<string, string | undefined>;

export function readFlags(env: Env): ConfigFlags {
  const limit = Number(env.RHEINGOLD_ADVISOR_MAX_CONTEXT);
  return {
    advisorMaxContext: Number.isFinite(limit) && limit > 0 ? limit : undefined,
    noCalendar: Boolean(env.RHEINGOLD_NO_CALENDAR),
    usageFile: env.RHEINGOLD_USAGE_FILE || undefined,
    child: Boolean(env.RHEINGOLD_CHILD)
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
const textMap = (value: unknown): Record<string, string> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
/** Only a list of nothing but texts; anything else is empty, so a typing error opens nothing. */
const textList = (value: unknown): string[] => (Array.isArray(value) && value.every((x) => typeof x === "string") ? value : []);

const listMap = (value: unknown): Record<string, string[]> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter((e): e is [string, unknown[]] => Array.isArray(e[1]))
          .map(([k, v]) => [k, v.filter((x): x is string => typeof x === "string")])
      )
    : {};

/** Minutes a check may take: without a number of its own, and at most. */
const MINUTES = { usual: 10, most: 120 };
/** Folders inside the repo, as plain names; anything else could take the whole repo out of the count and is ignored. */
const folders = (value: unknown): string[] =>
  (Array.isArray(value) ? value : []).filter((v): v is string => typeof v === "string" && v.split("/").every((part) => /^[\w-][\w.-]*$/.test(part)));
/** An entry without a usable command is left out; the gate engine then says that the repo has none. */
const checkMap = (value: unknown): Record<string, RepoCheck> =>
  Object.fromEntries(Object.entries(isRecord(value) ? value : {}).flatMap(([repo, own]) => {
    if (!isRecord(own) || !Array.isArray(own.command) || !own.command.length || !own.command.every((word) => text(word) !== undefined)) return [];
    const minutes = typeof own.minutes === "number" && own.minutes > 0 ? Math.min(own.minutes, MINUTES.most) : MINUTES.usual;
    const notes = folders(own.notes);
    return [[repo, { command: own.command as string[], minutes, ...(notes.length ? { notes } : {}) }]];
  }));

/** Reads the config file; `warning` explains why defaults are used. */
function readFile(root: string): { data: Record<string, unknown>; warning?: string; broken?: boolean } {
  const file = join(root, CONFIG_FILE);
  if (!existsSync(file)) {
    // A rheingold workspace (it has personas) should carry its own config; a bare folder needs none.
    const needsOne = existsSync(join(root, ".agents", "personas"));
    return { data: {}, warning: needsOne ? `${CONFIG_FILE} is missing: neutral defaults in use` : undefined };
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (!isRecord(parsed)) return { data: {}, warning: `${CONFIG_FILE} is not a JSON object: neutral defaults in use`, broken: true };
    return { data: parsed };
  } catch (error) {
    return { data: {}, warning: `${CONFIG_FILE} is broken (${(error as Error).message.split("\n")[0]}): neutral defaults in use`, broken: true };
  }
}

/** The workspace config: file over neutral defaults, env flags read once. Never throws. */
export function createConfig(root: string, env: Env = process.env, execPath: string = process.execPath): Config {
  const { data, warning, broken } = readFile(root);
  const { userName, blockedChars, node, modes, band, personaNames, exampleBrand, advisorName, defaultGuideline, gates, ...layout } = data;
  return {
    layout: mergeLayout(DEFAULT_LAYOUT, layout as Partial<Layout>),
    userName: text(userName) ?? "the user",
    blockedChars: text(blockedChars),
    node: env.RHEINGOLD_NODE || text(node) || execPath,
    modes: textMap(modes),
    band: listMap(band),
    personaNames: textMap(personaNames),
    exampleBrand: text(exampleBrand) ?? "Instagram/Acme",
    advisorName: text(advisorName),
    ...(isRecord(gates) ? { gates: { roles: listMap(gates.roles), ...(isRecord(gates.architecture) ? { architecture: { exempt: textList(gates.architecture.exempt) } } : {}), ...(isRecord(gates.checks) ? { checks: checkMap(gates.checks) } : {}), ...(typeof gates.softTokens === "number" && gates.softTokens > 0 ? { softTokens: gates.softTokens } : {}) } } : {}),
    ...(isRecord(defaultGuideline) && text(defaultGuideline.brand) && text(defaultGuideline.path)
      ? { defaultGuideline: { brand: String(defaultGuideline.brand), path: String(defaultGuideline.path) } }
      : {}),
    flags: readFlags(env),
    ...(warning ? { warning } : {}),
    ...(broken ? { broken } : {})
  };
}
