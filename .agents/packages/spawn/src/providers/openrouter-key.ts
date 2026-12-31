/*
 * ---metadata---
 * type: app-source
 * @description: The OpenRouter key for children of the Codex CLI on its OpenRouter profile: from this process, else from the user's interactive zsh. Never logged.
 * @layer: infra
 * @depends: node:child_process
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: create, moved out of providers/pi.ts (PIR-01)
 */
import { spawnSync } from "node:child_process";

let cachedKey: string | undefined;

/** The OpenRouter key from this process or, for hosts started without it, from the user's interactive zsh. Never logged. */
export function openRouterKey(): string | undefined {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  if (cachedKey) return cachedKey;
  const out = spawnSync("/bin/zsh", ["-i", "-c", 'printf "@@K@@%s@@K@@" "$OPENROUTER_API_KEY"'], { encoding: "utf8", timeout: 15_000 });
  const key = /@@K@@(.*?)@@K@@/.exec(out.stdout ?? "")?.[1];
  cachedKey = key || undefined;
  return cachedKey;
}
