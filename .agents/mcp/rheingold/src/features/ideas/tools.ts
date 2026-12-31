/*
 * ---metadata---
 * type: app-source
 * @description: MCP tools ideas_catalog and money_catalog (names and schemas frozen, F6); description texts take the folders from Config.
 * @layer: backend
 * @depends: @modelcontextprotocol/sdk, kernel/tool-result.ts, features/ideas/logic.ts
 * last-updated: 2026-11-29
 * last-model: claude-opus-5-5
 * last-change: modes hook removed (the user 2026-12-21, old-system)
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { jsonResult, type Layout } from "../../kernel/index.ts";
import { ideasCatalog, moneyCatalog, type IdeaStore } from "./logic.ts";

export function registerIdeasTools(server: McpServer, deps: { store: IdeaStore; layout: Layout }): void {
  const { store, layout } = deps;
  server.tool(
    "ideas_catalog",
    `Every idea in ${layout.ideas} with its full metadata, tags, a body summary, and its existing creative, planning and analysis files.`,
    {},
    async () => jsonResult(ideasCatalog(store, layout))
  );

  server.tool(
    "money_catalog",
    `Every money idea or claim in ${layout.research} with its full metadata, tags, a body summary, its business and planning files, and the latest analysis.`,
    {},
    async () => jsonResult(moneyCatalog(store, layout))
  );
}
