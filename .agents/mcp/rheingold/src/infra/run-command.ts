/*
 * ---metadata---
 * type: app-source
 * @description: Adapter for RunCommand over node:child_process: no shell, a hard time limit (SIGTERM, then SIGKILL, to the started process only), the end of its output. The command does not see the git and rheingold variables of this process, and finds the programs next to the configured node.
 * @layer: infra
 * @depends: node:child_process, node:path, kernel/run-command.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: a failed command keeps the lines that name the failure (BUG-01)
 */
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { delimiter } from "node:path";
import type { Readable } from "node:stream";
import { failing, type RunCommand } from "../kernel/index.ts";

/** Characters kept of the output: its end, of a failed command the lines that name the failure. */
const KEPT = 8000;
/** Characters looked at for them. */
const READ = 2_000_000;
/** Wait after SIGTERM, after SIGKILL, and for a pipe another process still holds. */
const GRACE = 5000;
/** A repository a git hook works in, a child marker or colours would change what the check does. */
const OURS = /^(?:GIT_|RHEINGOLD_|FORCE_COLOR$)/;

/** `bin` = folder searched before PATH; the server of a desktop host starts with a short one. */
export function createRunCommand(bin: string, grace = GRACE): RunCommand {
  return ([program = "", ...args], cwd, ms, started) =>
    new Promise((done) => {
      const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !OURS.test(name))), NO_COLOR: "1", PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter) };
      let output = "";
      let problem: string | undefined;
      let code: number | null = null;
      let timer: NodeJS.Timeout | undefined;
      let child: ChildProcessByStdio<null, Readable, Readable>;
      try {
        child = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) {
        // Words no program can be given, such as one with a null character.
        return done({ code, output, problem: `${program} did not start (${error instanceof Error ? error.message : String(error)})` });
      }
      const settle = () => {
        clearTimeout(timer);
        clearTimeout(limit);
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        const text = output.trim();
        done({ code, output: code ? failing(text, KEPT) : text.slice(-KEPT), ...(problem ? { problem } : {}) });
      };
      const stop = () => {
        problem = `it was stopped after ${Math.round(ms / 1000)} s, its time limit`;
        child.kill();
        timer = setTimeout(() => {
          child.kill("SIGKILL");
          timer = setTimeout(settle, grace);
        }, grace);
      };
      const limit = setTimeout(stop, ms);
      for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (output = (output + text).slice(-READ)));
      child.on("error", (error) => {
        if (child.pid !== undefined) return;
        problem = `${program} did not start (${error.message})`;
        settle();
      });
      child.on("exit", (exit, signal) => {
        code = exit;
        if (signal) problem ??= `it was ended by ${signal}`;
        clearTimeout(limit);
        clearTimeout(timer);
        timer = setTimeout(settle, grace);
      });
      child.on("close", () => child.pid !== undefined && settle());
      if (child.pid !== undefined) started?.(child.pid);
    });
}
