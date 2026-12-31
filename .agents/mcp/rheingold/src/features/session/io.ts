/*
 * ---metadata---
 * type: app-source
 * @description: Persona check (a persona id with an identity.md under .agents/personas) and NoteTimes (markdown modification times, two levels deep, as gates.ts collected them) over Fs and Paths.
 * @layer: data
 * @depends: kernel/ports.ts, features/session/logic/close.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi removed (PIR-01)
 */
import type { Fs, Paths } from "../../kernel/index.ts";
import type { NoteTimes } from "./logic/close.ts";

export function createPersonaExists(fs: Fs, paths: Paths): (id: string) => boolean {
  return (id) => fs.exists(paths.join(paths.root, ".agents", "personas", id, "identity.md"));
}

/** The personas a text names as whole words: id, `display_name`, or the nickname in brackets after the id in the description. */
export function createPersonasNamed(fs: Fs, paths: Paths): (text: string) => string[] {
  const dir = paths.join(paths.root, ".agents", "personas");
  return (text) => {
    const words = new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*/gu) ?? []);
    if (words.size === 0 || !fs.exists(dir)) return [];
    return fs.list(dir).filter((id) => {
      if (words.has(id)) return true;
      const card = fs.read(paths.join(dir, id, "identity.md")) ?? "";
      const names = [/^display_name:\s*(\S+)\s*$/m, /^description:\s*\S+ \(([A-Za-z0-9-]+)\)/m].map((find) => find.exec(card)?.[1]?.toLowerCase());
      return names.some((name) => name !== undefined && words.has(name));
    });
  };
}

export function createNoteTimes(fs: Fs, paths: Paths): NoteTimes {
  const collect = (dir: string, depth: number): Date[] => {
    if (!fs.exists(dir) || depth > 2) return [];
    const found: Date[] = [];
    for (const name of fs.list(dir)) {
      const path = paths.join(dir, name);
      const stat = fs.stat(path);
      if (stat?.isDirectory) found.push(...collect(path, depth + 1));
      else if (name.endsWith(".md") && stat) found.push(new Date(stat.mtimeMs));
    }
    return found;
  };
  return { mtimes: (rel) => collect(paths.join(paths.root, rel), 0) };
}
