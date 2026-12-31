/*
 * ---metadata---
 * type: app-source
 * @description: Calendar adapter: the EventKit bridge native/calendar.swift, built into its own app bundle RheingoldCalendar.app (icon native/RheingoldCalendar.icns, the Touchbar Rheingold R; bundle id com.kraftreich.rheingold.calendar, calendar usage keys, ad-hoc signed) in ~/Library/Caches/rheingold and run through LaunchServices (`open`), so macOS asks for and keeps calendar access for the bridge itself, not for the host IDE. The binary is rebuilt when the source hash changes; stdin and stdout pass through temp files. macOS-only and RHEINGOLD_NO_CALENDAR checks inside; nothing compiles at import time.
 * @layer: infra
 * @depends: node:child_process, node:crypto, node:fs, node:os, node:path, kernel/ports.ts, infra/root.ts
 * last-updated: 2026-12-10
 * last-model: claude-opus-5-5 (elizabeth)
 * last-change: app icon native/RheingoldCalendar.icns (Touchbar Rheingold R); bridge runs as its own app bundle through `open` (own TCC identity)
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Calendar, CalendarResult } from "../kernel/index.ts";
import { packageDir } from "./root.ts";

export type BridgeOptions = {
  source?: string;
  cacheDir?: string;
  platform?: string;
  disabled?: boolean;
};

export const BRIDGE_BUNDLE_ID = "com.kraftreich.rheingold.calendar";
const APP_NAME = "RheingoldCalendar.app";
const EXECUTABLE = "rheingold-calendar";
const ICON = "RheingoldCalendar.icns";
const USAGE = "Rheingold reads your calendars and syncs plan items tagged rheingold.";

const infoPlist = (version: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${BRIDGE_BUNDLE_ID}</string>
<key>CFBundleName</key><string>Rheingold Calendar</string>
<key>CFBundleExecutable</key><string>${EXECUTABLE}</string>
<key>CFBundleIconFile</key><string>${ICON}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>LSUIElement</key><true/>
<key>NSCalendarsFullAccessUsageDescription</key><string>${USAGE}</string>
<key>NSCalendarsUsageDescription</key><string>${USAGE}</string>
</dict></plist>
`;

export function createCalendarBridge(options: BridgeOptions = {}): Calendar {
  const source = options.source ?? join(packageDir(), "native", "calendar.swift");
  const cacheDir = options.cacheDir ?? join(homedir(), "Library", "Caches", "rheingold");
  const platform = options.platform ?? process.platform;
  const disabled = options.disabled ?? Boolean(process.env.RHEINGOLD_NO_CALENDAR);

  /** App bundle at a fixed path (keeps the calendar grant); binary rebuilt once per source hash. */
  const bundle = (): string => {
    const icon = join(dirname(source), ICON);
    const sum = createHash("sha1").update(readFileSync(source));
    if (existsSync(icon)) sum.update(readFileSync(icon));
    const hash = sum.digest("hex").slice(0, 10);
    const app = join(cacheDir, APP_NAME);
    const stamp = join(cacheDir, "RheingoldCalendar.source-hash"); // outside the bundle: codesign seals every file inside
    if (existsSync(stamp) && readFileSync(stamp, "utf8") === hash) return app;
    const macos = join(app, "Contents", "MacOS");
    mkdirSync(macos, { recursive: true });
    execFileSync("swiftc", ["-O", source, "-o", join(macos, EXECUTABLE)], { stdio: "pipe", timeout: 180_000 });
    if (existsSync(icon)) {
      mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
      copyFileSync(icon, join(app, "Contents", "Resources", ICON));
    }
    writeFileSync(join(app, "Contents", "Info.plist"), infoPlist(hash));
    execFileSync("codesign", ["--force", "--sign", "-", app], { stdio: "pipe", timeout: 60_000 });
    writeFileSync(stamp, hash);
    return app;
  };

  const run = (args: string[], input?: string): CalendarResult => {
    if (platform !== "darwin") return { ok: false, error: "macOS Calendar is only available on macOS" };
    if (disabled) return { ok: false, error: "calendar disabled (RHEINGOLD_NO_CALENDAR)" };
    const io = mkdtempSync(join(tmpdir(), "rheingold-cal-"));
    try {
      const stdin = join(io, "in.json");
      const stdout = join(io, "out.json");
      writeFileSync(stdin, input ?? "");
      writeFileSync(stdout, "");
      // -W waits for the bridge, -n a fresh instance, -g stays in the background.
      execFileSync("open", ["-W", "-n", "-g", bundle(), "--stdin", stdin, "--stdout", stdout, "--args", ...args], {
        stdio: "pipe",
        timeout: 120_000
      });
      const text = readFileSync(stdout, "utf8").trim();
      if (!text) return { ok: false, error: `calendar bridge gave no output; if access was denied run: tccutil reset Calendar ${BRIDGE_BUNDLE_ID}` };
      const result = JSON.parse(text) as CalendarResult;
      if (result.ok !== true && /denied/.test(String(result.error ?? ""))) {
        return { ...result, error: `${String(result.error)} (app "Rheingold Calendar"; to ask again: tccutil reset Calendar ${BRIDGE_BUNDLE_ID})` };
      }
      return result;
    } catch (error) {
      return { ok: false, error: (error as Error).message.split("\n")[0] };
    } finally {
      rmSync(io, { recursive: true, force: true });
    }
  };

  return {
    read: (days) => run(["read", String(days)]),
    sync: (calendar, itemsJson) => run(["sync", calendar], itemsJson)
  };
}
