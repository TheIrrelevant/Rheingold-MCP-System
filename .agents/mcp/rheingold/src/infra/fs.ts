/*
 * ---metadata---
 * type: app-source
 * @description: Fs adapter over node:fs (sync, UTF-8): exists, read, write, append, mkdir, list, listStrict, listDeep, stat, digest, realpath; reads and listings never throw.
 * @layer: infra
 * @depends: node:fs, kernel/ports.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: listStrict (FSR-01)
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import type { Fs } from "../kernel/index.ts";

export function createFs(): Fs {
  return {
    exists: (path) => existsSync(path),
    read: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    write: (path, text) => writeFileSync(path, text),
    append: (path, text) => appendFileSync(path, text),
    mkdir: (path) => {
      mkdirSync(path, { recursive: true });
    },
    list: (path) => {
      try {
        return readdirSync(path);
      } catch {
        return [];
      }
    },
    listStrict: (path) => {
      try {
        return readdirSync(path);
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : undefined;
      }
    },
    listDeep: (path) => {
      try {
        return readdirSync(path, { recursive: true }).map(String);
      } catch {
        return [];
      }
    },
    stat: (path) => {
      try {
        const s = statSync(path);
        return { isFile: s.isFile(), isDirectory: s.isDirectory(), size: s.size, mtimeMs: s.mtimeMs };
      } catch {
        return undefined;
      }
    },
    digest: (path) => {
      try {
        return createHash("sha256").update(readFileSync(path)).digest("hex");
      } catch {
        return undefined;
      }
    },
    realpath: (path) => {
      try {
        return realpathSync.native(path);
      } catch {
        return undefined;
      }
    }
  };
}
