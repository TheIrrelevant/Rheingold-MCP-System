/*
 * ---metadata---
 * type: app-source
 * @description: Session state store (SessionPort) over TempStore: <tmpdir>/rheingold-session/<id>.json (F9), one flat JSON object as before. `patch` writes one key and only for its owner in SESSION_OWNERS (ADR 0007); any other owner throws. No whole-state write. Each patch is one locked read-merge-replace, so concurrent hooks keep each other's keys; a function value sees the current value. A broken record is reported, set aside in the corrupt area and counts as empty. Permissions belong to the prompt they were given in (beginTurn), so one that could not be closed still ends with the next prompt.
 * @layer: data
 * @depends: kernel/ports.ts, features/session/logic/shape.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: approvedTexts is a permission (REL-11a)
 */
import { SESSION_OWNERS, type Log, type SessionPort, type SessionView, type TempStore } from "../../kernel/index.ts";
import { checkedState } from "./logic/shape.ts";

export interface SessionStore extends SessionPort {
  /** A new prompt with its own `mark`: every permission given before it stops counting. Needs no lock, so no other writer can hold it up. */
  beginTurn(id: string, mark: string): void;
}

const SOURCE = "session state";

/** What the user opens for one prompt only. */
const PERMISSIONS: readonly (keyof SessionView)[] = ["profileUnlocked", "archApproved", "generateApproved", "routeSwitch", "approvedPosts", "approvedTexts", "personaAsked", "testsApproved"];

/** The record as it counts in `turn`: permissions of another prompt are gone, whatever is still stored. */
function inTurn(state: SessionView, turn: string | undefined): SessionView {
  if (state.turn === turn) return state;
  return Object.fromEntries(Object.entries(state).filter(([key]) => key !== "turn" && !PERMISSIONS.includes(key as keyof SessionView)));
}

/** The prompt each session is at in this process, per temp store: a permission given while a newer prompt began belongs to neither. */
const BEGUN = new WeakMap<TempStore, Map<string, string>>();

/** `log` hears of a record that cannot be read: it then counts as empty, so every permission is closed and the persona is asked again. */
export function createSessionStore(temp: TempStore, log?: Log): SessionStore {
  const lost = (id: string, error: unknown) =>
    log?.error(`the state of session ${id} is unreadable (${error instanceof Error ? error.message : String(error)}); all permissions are closed, call persona_select again`, SOURCE);
  return {
    beginTurn: (id, mark) => {
      temp.write("turn", id, mark);
      BEGUN.set(temp, (BEGUN.get(temp) ?? new Map<string, string>()).set(id, mark));
    },
    read: (id) => {
      try {
        return inTurn(checkedState(temp.read("session", id)), temp.read("turn", id));
      } catch (error) {
        lost(id, error);
        return {};
      }
    },
    patch: (id, owner, key, value) => {
      if (SESSION_OWNERS[key] !== owner) {
        throw new Error(`session state: ${owner} may not write ${String(key)} (owner: ${SESSION_OWNERS[key] ?? "none"})`);
      }
      temp.update("session", id, (text) => {
        const turn = temp.read("turn", id);
        const mine = BEGUN.get(temp)?.get(id);
        if (PERMISSIONS.includes(key) && mine !== undefined && mine !== turn) throw new Error(`a newer prompt of session ${id} began; ${String(key)} stays closed`);
        let state: SessionView = {};
        try {
          state = inTurn(checkedState(text), turn);
        } catch (error) {
          lost(id, error);
          temp.write("corrupt", id, text ?? "");
        }
        const mark = PERMISSIONS.includes(key) ? { turn } : {};
        return JSON.stringify({ ...state, ...mark, [key]: typeof value === "function" ? value(state[key]) : value });
      });
    }
  };
}
