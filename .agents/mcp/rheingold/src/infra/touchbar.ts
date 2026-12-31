/*
 * ---metadata---
 * type: app-source
 * @description: Touchbar adapters (ADR 0015, ADR 0007 of Touchbar Rheingold): the record folder ~/.rheingold/touchbar/v1/sessions (atomic per-process temp + rename, JSON, hourly sweep marker), the info bar starter (pid file + single-pid ps check, /usr/bin/open -g detached, 10 s marker), the session origin (bundle id from the environment, ancestor pids) and the agy usage snapshot (claim marker, atomic write, `agy usage --json`, detached refresh; Touchbar ADR 0010).
 * @layer: infra
 * @depends: node:fs, node:path, node:os, node:child_process
 * last-updated: 2026-12-21
 * last-model: claude-opus-5-5
 * last-change: processAlive for the dead-child close (Touchbar ADR 0010 amendment 4)
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, uptime } from "node:os";
import { join } from "node:path";

const HOUR = 3_600_000;
const START_GAP = 10_000;

export interface RawTouchbarStore {
  read(name: string): unknown;
  write(name: string, value: unknown): void;
  remove(name: string): void;
  list(): string[];
  sweepDue(now: number): boolean;
}

/** Base folder: env RHEINGOLD_TOUCHBAR_DIR (tests), else ~/.rheingold/touchbar. */
export function touchbarBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.RHEINGOLD_TOUCHBAR_DIR || join(homedir(), ".rheingold", "touchbar");
}

export function createTouchbarStore(base: string): RawTouchbarStore {
  const dir = join(base, "v1", "sessions");
  const marker = join(base, "v1", ".swept");
  const file = (name: string) => join(dir, name);
  return {
    read: (name) => {
      try {
        return JSON.parse(readFileSync(file(name), "utf8"));
      } catch {
        return undefined;
      }
    },
    write: (name, value) => {
      mkdirSync(dir, { recursive: true });
      // Per-process temp name: parallel tool hooks of one session must not share it.
      const tmp = `${file(name)}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(value)}\n`);
      renameSync(tmp, file(name));
    },
    remove: (name) => rmSync(file(name), { force: true }),
    list: () => {
      try {
        return readdirSync(dir).filter((n) => n.endsWith(".json"));
      } catch {
        return [];
      }
    },
    sweepDue: (now) => {
      let last = 0;
      try {
        last = statSync(marker).mtimeMs;
      } catch {
        // never swept
      }
      if (now - last < HOUR) return false;
      mkdirSync(join(base, "v1"), { recursive: true });
      writeFileSync(marker, `${now}\n`);
      return true;
    }
  };
}

/** True when `pid` is a running Touchbar Rheingold (a reused pid of another program does not count). */
function isBar(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  const r = spawnSync("/bin/ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8", timeout: 2000 });
  return r.status === 0 && r.stdout.includes("TouchbarRheingold");
}

export function createAppStarter(bundle: string, base: string): { ensureRunning(now: number): void } {
  const pidFile = join(base, "app.pid");
  const marker = join(base, ".started");
  return {
    ensureRunning: (now) => {
      try {
        const pid = Number.parseInt(readFileSync(pidFile, "utf8"), 10);
        if (isBar(pid)) return;
      } catch {
        // no pid file: not running
      }
      try {
        if (now - statSync(marker).mtimeMs < START_GAP) return;
      } catch {
        // never started
      }
      if (!existsSync(bundle)) return;
      try {
        mkdirSync(base, { recursive: true });
        writeFileSync(marker, `${now}\n`);
        const child = spawn("/usr/bin/open", ["-g", bundle], { stdio: "ignore", detached: true });
        child.on("error", () => undefined);
        child.unref();
      } catch {
        // starting the bar must never break a hook
      }
    }
  };
}

/** Bundle id of the hosting app (macOS passes it down) and up to 12 ancestor pids, for tap-to-jump. */
export function touchbarOrigin(env: NodeJS.ProcessEnv = process.env): { bundleId?: string; pids: number[] } | undefined {
  const pids: number[] = [];
  let pid = process.ppid;
  for (let i = 0; i < 12 && pid > 1; i++) {
    pids.push(pid);
    const r = spawnSync("/bin/ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 });
    const parent = Number.parseInt(r.stdout.trim(), 10);
    if (!Number.isInteger(parent)) break;
    pid = parent;
  }
  const bundleId = env.__CFBundleIdentifier?.replace(/[^A-Za-z0-9._-]/g, "") || undefined;
  return bundleId || pids.length ? { ...(bundleId ? { bundleId } : {}), pids } : undefined;
}

/** agy usage snapshot files under <base>/v1/usage: `agy.json` (atomic) and the claim marker `.agy-claim` (mtime). */
export function createAgyUsageStore(base: string): { lastClaim(): number | undefined; claim(now: number): void; write(value: unknown): void } {
  const dir = join(base, "v1", "usage");
  const marker = join(dir, ".agy-claim");
  return {
    lastClaim: () => {
      try {
        return statSync(marker).mtimeMs;
      } catch {
        return undefined;
      }
    },
    claim: (now) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(marker, `${now}\n`);
    },
    write: (value) => {
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `agy.json.${process.pid}.tmp`);
      writeFileSync(tmp, `${JSON.stringify(value)}\n`);
      renameSync(tmp, join(dir, "agy.json"));
    }
  };
}

/** stdout of `agy usage --json` (env RHEINGOLD_AGY_BIN, else ~/.gemini/bin/agy), or undefined on any failure. */
export function runAgyUsage(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const bin = env.RHEINGOLD_AGY_BIN || join(homedir(), ".gemini", "bin", "agy");
  try {
    return execFileSync(bin, ["usage", "--json"], { encoding: "utf8", timeout: 20_000, maxBuffer: 1 << 20, cwd: homedir(), stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
}

/** Starts `node <script> <args>` detached, outside the workspace, flagged so the agy hook mode exits at once inside it. */
export function startDetached(script: string, args: string[]): void {
  try {
    const env = { ...process.env, RHEINGOLD_AGY_USAGE_CHILD: "1" };
    const child = spawn(process.execPath, ["--experimental-strip-types", script, ...args], { stdio: "ignore", detached: true, cwd: homedir(), env });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // a refresh must never break a hook
  }
}

/** Home folder of the user (Codex internal sessions live under ~/.codex). */
export function userHome(): string {
  return homedir();
}

/** True while `pid` runs: signal 0 sends nothing; EPERM means it runs under another user, ESRCH that it is gone. */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Epoch ms of the last boot. */
export function lastBootAt(): number {
  return Date.now() - uptime() * 1000;
}
