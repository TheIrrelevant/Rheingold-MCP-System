/*
 * ---metadata---
 * type: app-source
 * @description: Spawn routes by model family (ADR 0018 point 3, SMF-03 decision 4): the model id names the family (claude/, gpt/, gemini/; codex/ is a gpt/ alias during the transition), the route table (.agents/spawn-routes.md, one line per family) names the provider, and the provider gets the model in its own form. Pure: the MCP reads the file and passes its text. Only built routes resolve; an unbuilt one, and a model that names no family, returns a clear refusal, never a fallback.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: no Free family, a model without a family is refused (PIR-01)
 */

export type Family = "claude" | "gpt" | "gemini";

export interface RouteLine {
  route: string;
  /** Monthly cap in USD on a paid route; spawns stop when the month's charges reach it. */
  capUsd?: number;
}

export type RouteTable = Record<Family, RouteLine>;

/** Today's routes (ADR 0018 point 3); also used when the table file is missing or a line is unreadable. */
export const DEFAULT_ROUTES: RouteTable = {
  claude: { route: "claude" },
  gpt: { route: "codex" },
  gemini: { route: "google" }
};

/** Routes built per family; a table line naming any other route is refused until it is built. */
export const BUILT_ROUTES: Record<Family, string[]> = {
  claude: ["claude"],
  gpt: ["codex"],
  gemini: ["google"]
};

const FAMILY_WORDS: Record<string, Family> = { claude: "claude", gpt: "gpt", codex: "gpt", gemini: "gemini" };

/** Family of a model id and the rest after the family prefix; without a known prefix there is no family (the full id is the rest). */
export function familyOf(model: string | undefined): { family?: Family; rest: string } {
  const m = (model ?? "").trim();
  const [head, ...tail] = m.split("/");
  const family = FAMILY_WORDS[head.toLowerCase()];
  return family ? { family, rest: tail.join("/") } : { rest: m };
}

/**
 * The table in `.agents/spawn-routes.md`: rows `| <Family> | <route> | <cap> | ... |`. Unknown families
 * and header rows are skipped; a family without a readable row keeps its default.
 */
export function parseRoutes(text: string | undefined): RouteTable {
  const table: RouteTable = { ...DEFAULT_ROUTES };
  for (const line of (text ?? "").split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 4) continue;
    const family = FAMILY_WORDS[cells[1].toLowerCase()];
    const route = cells[2].toLowerCase();
    if (!family || !/^[a-z][a-z0-9-]*$/.test(route)) continue;
    const cap = Number(cells[3].replace(/[^0-9.]/g, ""));
    table[family] = cells[3] && Number.isFinite(cap) && cap > 0 ? { route, capUsd: cap } : { route };
  }
  return table;
}

/** Display names in messages and in the user's switch sentence. */
export const FAMILY_NAME: Record<Family, string> = { claude: "Claude", gpt: "GPT", gemini: "Gemini" };

/** The sentence the user can say to move a family to another route (ADR 0018 point 4). */
export function switchSentence(family: Family, route = "<route>"): string {
  return `the user switches with one sentence naming the family and the route, e.g. "${FAMILY_NAME[family]} -> ${route}".`;
}

export type Resolved =
  | { ok: true; family: Family; route: string; capUsd?: number; providerModel: string | undefined }
  | { ok: false; family?: Family; route: string; reason: string };

/** The route of a request that names no family: nothing runs, and nothing is guessed. */
export const NO_ROUTE = "none";

/** Provider-form model id per built route; a bare family word maps to the provider's default alias (codex, claude, gemini). */
function providerModel(route: string, rest: string): string {
  const word = route === "codex" ? "codex" : route === "google" ? "gemini" : "claude";
  return rest ? `${word}/${rest}` : word;
}

/** The route of a requested model under the table, or a refusal naming why (no family, unbuilt route). */
export function resolveRoute(table: RouteTable, model: string | undefined): Resolved {
  const { family, rest } = familyOf(model);
  if (!family) {
    const asked = rest ? `"${rest}" names no model family` : "No model was named";
    return { ok: false, route: NO_ROUTE, reason: `${asked}. Nothing was started. Name one as claude/<alias>, gpt/<model> or gemini/<model> (spawn_models lists them).` };
  }
  const line = table[family];
  if (!BUILT_ROUTES[family].includes(line.route)) {
    return { ok: false, family, route: line.route, reason: `The ${FAMILY_NAME[family]} route "${line.route}" in .agents/spawn-routes.md is not built yet (built: ${BUILT_ROUTES[family].join(", ")}). Nothing was started. ${switchSentence(family, BUILT_ROUTES[family][0])}` };
  }
  return { ok: true, family, route: line.route, ...(line.capUsd ? { capUsd: line.capUsd } : {}), providerModel: providerModel(line.route, rest) };
}
