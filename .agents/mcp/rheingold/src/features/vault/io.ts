/*
 * ---metadata---
 * type: app-source
 * @description: VaultTree over the Fs port. A file that cannot be read throws, and so does a folder that cannot be listed, as the readFileSync calls it replaces did (the hook then fails open).
 * @layer: data
 * @depends: kernel/ports.ts, features/vault/logic/ports.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: a folder that cannot be listed throws (FSR-01)
 */
import type { Fs } from "../../kernel/index.ts";
import type { VaultTree } from "./logic/ports.ts";

export function createVaultTree(fs: Fs): VaultTree {
  return {
    exists: (path) => fs.exists(path),
    list: (dir) => {
      const names = fs.listStrict(dir);
      if (!names) throw new Error(`Cannot list ${dir}`);
      return names;
    },
    isDir: (path) => fs.stat(path)?.isDirectory === true,
    read: (path) => {
      const text = fs.read(path);
      if (text === undefined) throw new Error(`Cannot read ${path}`);
      return text;
    },
    write: (path, text) => fs.write(path, text)
  };
}
