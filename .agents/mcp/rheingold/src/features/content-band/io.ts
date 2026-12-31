/*
 * ---metadata---
 * type: app-source
 * @description: ContentFiles over Fs and Paths: the monthly content files of every brand (<agency>/<platform>/<brand>/<content>/...), found by the path pattern of the layout and read when asked; a folder that cannot be read is handed on as lost, with the names known of it.
 * @layer: data
 * @depends: kernel/ports.ts, kernel/layout.ts, features/content-band/logic/approval.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: unreadable folders are lost, not empty (FSR-01)
 */
import { templateBody, type Fs, type Layout, type Paths } from "../../kernel/index.ts";
import type { ContentFiles } from "./logic/approval.ts";

/** Walks platform, brand, content folder and the template of the file, one level at a time, and only where a content file can lie. */
export function createContentFiles(fs: Fs, paths: Paths, layout: Pick<Layout, "agency" | "brand" | "contentFile">, contentFile: RegExp): ContentFiles {
  const template = layout.contentFile.split("/").map((part) => new RegExp(`^${templateBody(part)}$`, "i"));
  const content = layout.brand.content.toLowerCase().split("/").map((part) => (name: string) => name.toLowerCase() === part);
  const fits = [() => true, () => true, ...content, ...template.map((one) => (name: string) => one.test(name))];
  /** `known` are the folder names below the agency folder. A folder is lost when it cannot be listed, or when a name in it has no state. */
  const walk = (dir: string, known: string[]): ReturnType<ContentFiles> => {
    const names = fs.listStrict(dir)?.filter(fits[known.length]).map((name) => ({ name, path: paths.join(dir, name), stat: fs.stat(paths.join(dir, name)) }));
    const lost = !names || names.some(({ stat }) => !stat) ? [{ path: dir, text: undefined, lost: known }] : [];
    const last = known.length === fits.length - 1;
    const found = (names ?? []).flatMap(({ name, path, stat }) => (!last ? (stat?.isDirectory ? walk(path, [...known, name]) : []) : stat && contentFile.test(path) ? [{ path, text: fs.read(path) }] : []));
    return [...lost, ...found];
  };
  return () => walk(paths.join(paths.root, layout.agency), []);
}
