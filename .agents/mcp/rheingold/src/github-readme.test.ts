/*
 * ---metadata---
 * type: test
 * @description: The header of a README.md (rules/github.md GH-1): a write needs it, as front matter or in a comment GitHub does not show; the pre-commit check asks none. Other Markdown files keep the rule.
 * @depends: features/file-rules/index.ts, features/git-hooks/index.ts, kernel/index.ts, infra/fakes.ts, infra/git.ts
 * last-updated: 2026-12-30
 * last-model: claude-opus-5-6
 * last-change: create
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as files from "./features/file-rules/index.ts";
import { preCommit } from "./features/git-hooks/index.ts";
import { createEditSnapshot } from "./hosts/index.ts";
import { memoryFs, memoryTempStore } from "./infra/fakes.ts";
import { createGit } from "./infra/git.ts";
import { createPaths } from "./infra/paths.ts";
import { blockedChars, metadataPreview } from "./kernel/index.ts";

const paths = createPaths("/ws");
const TABLE = "---\ntype: readme\n---\n\n# App\n";
const HIDDEN = "<!-- ---metadata---\ntype: readme\n-->\n\n# App\n";
const PLAIN = "# App\n";
const fs = memoryFs({ "/ws/GITHUB/app/README.md": TABLE, "/ws/GITHUB/app/GUIDE.md": TABLE });
const deps: files.FileRulesDeps = { paths, snapshot: createEditSnapshot(fs), files: files.createFileText(fs), seen: files.createSeenList(memoryTempStore()), blocked: blockedChars("turkish") };
const write = (path: string, text: string) => files.checkWrite(deps, "/ws", path, text).allow;

test("GH-1: a README needs a header here, as front matter or hidden in a comment", () => {
  assert.equal(write("/ws/GITHUB/app/README.md", TABLE), true);
  assert.equal(write("/ws/GITHUB/app/README.md", HIDDEN), true);
  assert.equal(write("/ws/GITHUB/app/README.md", PLAIN), false);
  assert.equal(write("/ws/GITHUB/new/readme.md", PLAIN), false);
  assert.equal(write("/ws/GITHUB/app/README.md", `<!-- a note -->\n${PLAIN}`), false);
});

test("GH-1: blocked characters in a README are still refused", () => {
  assert.equal(write("/ws/GITHUB/app/README.md", `${HIDDEN}${String.fromCharCode(0x11f)}\n`), false);
});

test("GH-1: every other Markdown file keeps the front matter", () => {
  assert.equal(write("/ws/GITHUB/app/GUIDE.md", PLAIN), false);
  assert.equal(write("/ws/GITHUB/app/GUIDE.md", HIDDEN), false);
  assert.equal(write("/ws/GITHUB/app/MY-README.md", HIDDEN), false);
});

test("GH-1: the first read shows a hidden header without the text below it", () => {
  assert.equal(metadataPreview(HIDDEN), "type: readme");
});

test("GH-1: a commit asks no header of a README, and still asks it of the others", () => {
  const repo = mkdtempSync(join(tmpdir(), "gh1-"));
  try {
    const git = createGit();
    git.run(repo, ["init", "-q"]);
    const stage = (name: string) => {
      writeFileSync(join(repo, name), PLAIN);
      git.run(repo, ["add", name]);
      return preCommit({ git, paths: createPaths(repo), exists: existsSync, blocked: undefined }, repo);
    };
    assert.deepEqual(stage("README.md"), []);
    assert.deepEqual(stage("GUIDE.md"), ["Missing metadata header in GUIDE.md"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
