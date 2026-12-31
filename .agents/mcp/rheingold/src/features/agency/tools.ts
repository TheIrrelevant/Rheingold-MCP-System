/*
 * ---metadata---
 * type: app-source
 * @description: MCP tools agency_brands and agency_open (names and schemas frozen, F6); description texts take the agency folder and user name from Config.
 * @layer: backend
 * @depends: @modelcontextprotocol/sdk, zod, kernel/tool-result.ts, features/agency/logic.ts
 * last-updated: 2026-11-29
 * last-model: claude-opus-5-5
 * last-change: modes hook removed (the user 2026-12-21, old-system)
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { jsonResult, modePersonaName } from "../../kernel/index.ts";
import { listBrands, openBrand, type AgencyConfig, type AgencyStore } from "./logic.ts";

export function registerAgencyTools(server: McpServer, deps: { store: AgencyStore; config: AgencyConfig }): void {
  const { store, config } = deps;
  server.tool(
    "agency_brands",
    `List the brands the agency works on (${config.layout.agency}/<Platform>/<Brand>). ${modePersonaName(config, "agency", "The agency lead")} asks ${config.userName} to pick one.`,
    {},
    async () => jsonResult({ brands: listBrands(store, config), next: `Ask ${config.userName} which brand to work with, then call agency_open.` })
  );

  server.tool(
    "agency_open",
    "Open one brand and return its guideline, strategy and content files with descriptions.",
    {
      brand: z.string().describe(`Brand id as "<Platform>/<Brand>", for example ${config.exampleBrand}.`)
    },
    async ({ brand }) => {
      try {
        return jsonResult(openBrand(store, config, brand));
      } catch (error) {
        return { content: [{ type: "text" as const, text: error instanceof Error ? error.message : "agency_open failed" }], isError: true };
      }
    }
  );
}
