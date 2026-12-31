/*
 * ---metadata---
 * type: app-source
 * @description: Public surface of the rheingold kernel: types, ports and pure shared helpers. Re-exports only.
 * @layer: surface
 * @depends: types.ts, ports.ts, shared-files.ts, public-page.ts, patch-text.ts, find-run.ts, plugin.ts, hook-rule.ts, session-owners.ts, session-key.ts, notice.ts, prompt-text.ts, approval.ts, layout.ts, tool-result.ts, failing.ts, shell-words.ts, shell-signs.ts, front-matter.ts, exclusions.ts, file-checks.ts, checked-path.ts, shell-command.ts, shell-reads.ts, shell-follow.ts, shell-globs.ts, shell-place.ts, shell-inner.ts, shell-pipes.ts, shell-launch.ts, git-command.ts, names.ts
 * last-updated: 2026-12-24
 * last-model: claude-opus-5-6
 * last-change: failing (BUG-01)
 */
export { ALLOW, deny } from "./types.ts";
export type { Failure, Host, Outcome, Payload, Verdict } from "./types.ts";
export type {
  ApprovedText, Calendar, CalendarResult, Clock, Config, ConfigFlags, EditSnapshot, FileStat, Fs, Git, Hash, HookRules, HostDeps, Log, Paths, Pinger, RepoChange, RepoState, SessionPort, SessionReceipt, SessionView, TempArea, TempStore, Transcript, UsageSnapshot
} from "./ports.ts";
export type { SharedFiles } from "./shared-files.ts";
export type { OpenPage } from "./public-page.ts";
export type { CommandRun, RepoCheck, RunCommand } from "./run-command.ts";
export { findRuns } from "./find-run.ts";
export { parsePatch, patchedFiles, type PatchedFile, type PatchFile } from "./patch-text.ts";
export { noticeText, onePerSource } from "./notice.ts";
export { NO_SESSION, scopeTemp, sessionKey } from "./session-key.ts";
export { SESSION_OWNERS } from "./session-owners.ts";
export { userText } from "./prompt-text.ts";
export { approvalTargets, commandTargets, isCommanded, isRequested, isSlashCommand, openingCommand, type DirectCommand } from "./approval.ts";
export type { Ctx, HookInfra, Infra, PluginFactory, ToolGroup, ToolServer } from "./plugin.ts";
export type { AgentHost, HookEvent, HookRule, NotificationEvent, PromptEvent, ShellEvent, SubagentEvent, ToolEvent } from "./hook-rule.ts";
export { followed, followedSegments, inTime, judged, TOO_MUCH } from "./shell-follow.ts";
export { fits, GLOB, partsOf, plainForms, reach } from "./shell-globs.ts";
export { codeOf, globsOf, globWords, type Globs, type ShellPlace } from "./shell-place.ts";
export { heredocWord, shellSegments, stripHeredocs } from "./shell-words.ts";
export { budget, heredocAt, heredocBody, type Heredoc } from "./shell-signs.ts";
export type { Segment } from "./shell-pipes.ts";
export { isPython, launch, type Launch } from "./shell-launch.ts";
export { innerCommands } from "./shell-inner.ts";
export { frontMatter, frontmatterValue } from "./front-matter.ts";
export { jsonResult } from "./tool-result.ts";
export { failing } from "./failing.ts";
export { brandFolder, cleanPath, contentFilePattern, contentNamePattern, contentPathPattern, escapeRegex, mergeLayout, MONTHS, templateBody } from "./layout.ts";
export type { BrandFolders, Layout } from "./layout.ts";
export { BINARY_EXTS, checkedParts, EXCLUDED_DIRS, EXEMPT_FILES } from "./exclusions.ts";
export { blockedChars, hasTurkish, metadataPreview, metadataRule, newBlockedLines, newTurkishLines, type BlockedChars } from "./file-checks.ts";
export { extOf, hasMetadata, isChecked, isReadme } from "./checked-path.ts";
export { baseName, commandIndex, SHELL_TOOLS } from "./shell-command.ts";
export { commitsOrPushes, dryPush, gitCall, gitCalls, shellCode, skipsHooks, type GitCall } from "./git-command.ts";
export { readingCall, type ReadingCall, type WriteKind } from "./shell-reads.ts";
export { FILE_WRITES, folderOf, gateCall, modeNames, modePersonaName, opensSession, personaName, plainTool } from "./names.ts";
