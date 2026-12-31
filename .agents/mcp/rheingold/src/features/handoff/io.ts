/*
 * ---metadata---
 * type: app-source
 * @description: HandoffStore over the Fs and Paths ports: <root>/.agents/handoff/<slug>.md, link targets resolved against the workspace root and shown relative to the handoff folder.
 * @layer: data
 * @depends: kernel/ports.ts, features/handoff/logic/handoffs.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: a replace under a lock, an unreadable note is said (REL-08)
 */
import type { Fs, Paths, SharedFiles } from "../../kernel/index.ts";
import type { HandoffStore } from "./logic/handoffs.ts";

/** `shared` replaces a note under a lock between processes; without it (fakes) read and write are two steps. */
export function createHandoffStore(fs: Fs, paths: Paths, shared?: SharedFiles): HandoffStore {
  const dir = paths.join(paths.root, ".agents", "handoff");
  const fileOf = (name: string) => paths.join(dir, `${name}.md`);
  const load = (path: string): string | undefined => {
    const text = fs.read(path);
    if (text === undefined && fs.exists(path)) throw new Error(`${paths.relative(paths.root, path)} is there and cannot be read. Nothing was written; tell the user.`);
    return text;
  };
  return {
    link: (link) => {
      const path = paths.isAbsolute(link) ? link : paths.join(paths.root, link);
      return { href: paths.relative(dir, path), exists: fs.exists(path) };
    },
    file: (name) => paths.relative(paths.root, fileOf(name)),
    update: (name, change) => {
      if (shared) return shared.update(fileOf(name), change);
      const next = change(load(fileOf(name)));
      fs.mkdir(dir);
      fs.write(fileOf(name), next);
    },
    load: (name) => {
      const text = load(fileOf(name));
      return text === undefined ? undefined : { file: paths.relative(paths.root, fileOf(name)), text };
    },
    all: () =>
      fs.exists(dir)
        ? fs
            .list(dir)
            .filter((name) => name.endsWith(".md"))
            .map((name) => ({ name: name.slice(0, -3), file: paths.relative(paths.root, paths.join(dir, name)), text: fs.read(paths.join(dir, name)) }))
        : []
  };
}
