/*
 * ---metadata---
 * type: app-source
 * @description: Identity of a session's stored state (ADR 0022 decision 1, audit H9): sessionKey builds one key per host and exact id, scopeTemp puts a TempStore behind it. Without an id nothing is read or kept, so two unnamed sessions never share a record. Without a host (tests, tools) the id itself is the key.
 * @layer: shared
 * @depends: kernel/ports.ts, kernel/hook-rule.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: records of a host in their own folder (GAT-01b review 2, F1)
 */
import type { AgentHost } from "./hook-rule.ts";
import type { Hash, TempArea, TempStore } from "./ports.ts";

/** The session name of a payload that carries no id. */
export const NO_SESSION = "unknown";

/** Lower case only: the macOS file system does not tell "A" from "a". */
const PLAIN = /^[a-z0-9-]{1,96}$/;

/**
 * The storage key of one session, or undefined when the host sent no id. An id with other characters is hashed, never
 * rewritten. No plain id has an underscore, so a hashed key never equals a plain one.
 */
export function sessionKey(hash: Hash, host: AgentHost | undefined, id: string): string | undefined {
  if (id === "" || id === NO_SESSION) return undefined;
  if (host === undefined) return id;
  return PLAIN.test(id) ? `${host}_${id}` : `${host}__${hash.sha1(id)}`;
}

/** Keys a record written before host keys (2026-12-22) hands over; permissions and the child mark are not among them. */
const CARRIED = ["persona", "firstPrompt", "touched", "ending", "stopBlocks", "ended"];

function carryOver(text: string | undefined): string | undefined {
  try {
    const old = JSON.parse(text ?? "null") as Record<string, unknown> | null;
    return old ? JSON.stringify(Object.fromEntries(CARRIED.filter((k) => old[k] !== undefined).map((k) => [k, old[k]]))) : undefined;
  } catch {
    return undefined;
  }
}

/** The store as one host's sessions see it: every key is a session id of that host. Its records live in the `state` area, which no old raw name reaches. */
export function scopeTemp(temp: TempStore, hash: Hash, host: AgentHost | undefined): TempStore {
  const keyOf = (id: string) => sessionKey(hash, host, id);
  const at = (area: TempArea): TempArea => (area === "session" && host !== undefined ? "state" : area);
  const before = (area: TempArea, id: string) => (area === "session" && host !== undefined && PLAIN.test(id) ? carryOver(temp.read(area, id)) : undefined);
  return {
    ...temp,
    read: (area, id) => {
      const key = keyOf(id);
      return key === undefined ? undefined : temp.read(at(area), key) ?? before(area, id);
    },
    write: (area, id, text) => {
      const key = keyOf(id);
      if (key !== undefined) temp.write(at(area), key, text);
    },
    append: (area, id, text) => {
      const key = keyOf(id);
      if (key !== undefined) temp.append(at(area), key, text);
    },
    update: (area, id, change) => {
      const key = keyOf(id);
      if (key !== undefined) temp.update(at(area), key, (text) => change(text ?? before(area, id)));
    }
  };
}
