/*
 * ---metadata---
 * type: test
 * @description: REL-08 (step file docs/active/rheingold/agent-reliability/agent-reliability-08.md), AC1 and AC2, through the real tools on real files: notes per work item, revisions, names that share a file, links, and the notes of before.
 * @depends: features/handoff/index.ts, infra/index.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-08)
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as handoff from "./features/handoff/index.ts";
import { createClock, createFs, createPaths, createSharedFiles } from "./infra/index.ts";

type Reply = { error?: string; file: string; text: string; revision?: number; missingLinks?: string[]; items?: Array<{ item: string; status: string; revision: number }>; warning?: string };

function workspace() {
  const root = mkdtempSync(join(tmpdir(), "rel08-"));
  const locks = mkdtempSync(join(tmpdir(), "rel08-locks-"));
  const dir = join(root, ".agents/handoff");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "plan.md"), "x");
  const tools = new Map<string, (input: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>>();
  const store = handoff.createHandoffStore(createFs(), createPaths(root), createSharedFiles(root, locks));
  handoff.registerHandoffTools({ tool: (name: string, _t: string, _s: unknown, run: never) => void tools.set(name, run) } as never, { store, clock: createClock(), session: () => ({ model: "m", persona: "engineer" }) });
  const call = async (name: string, input: object) => {
    const out = await tools.get(name)!(input);
    const reply = JSON.parse(out.content[0].text) as Reply;
    assert.equal(out.isError ?? false, reply.error !== undefined);
    return reply;
  };
  return {
    dir, store,
    write: (project: string, session: string, more: object = {}) => call("handoff_write", { project, session, task: "t", done: ["a"], remaining: ["b"], next: `next of ${session}`, ...more }),
    read: (project: string, item?: string) => call("handoff_read", { project, item }),
    text: (name: string) => readFileSync(join(dir, `${name}.md`), "utf8")
  };
}
/** A note as it was written before items and revisions. */
const OLD = "---\ntype: handoff\ndescription: Current handoff for rheingold.\nproject: rheingold\nsession: s0\nmodel: m\npersona: engineer\nupdated: 2026-12-01T00:00:00.000Z\nstatus: open\nprogress: 1/2\n---\n\n# Handoff: rheingold\n\n## Notes and warnings\n\nrevision: 7\nitem: X\n";

test("AC1: two work items under one project -> both reload independently", async () => {
  const w = workspace();
  await w.write("rheingold", "s1", { item: "REL-08" });
  await w.write("rheingold", "s2", { item: "GAT-08" });
  assert.deepEqual(readdirSync(w.dir).sort(), ["rheingold--gat-08.md", "rheingold--rel-08.md"]);
  for (const [item, session] of [["REL-08", "s1"], ["gat 08", "s2"]]) {
    const note = await w.read("Rheingold", item);
    assert.match(note.text, new RegExp(`## Next step\\n\\nnext of ${session}`));
    assert.equal(note.revision, session === "s1" ? 1 : 2, "one count for the project");
  }
  const list = await w.read("rheingold");
  assert.deepEqual([list.file, list.items?.map((i) => i.item).sort()], ["", ["GAT-08", "REL-08"]], "the track is not guessed");
  assert.deepEqual(handoff.listOpenHandoffs(w.store).map((h) => [h.project, h.item]).sort(), [["rheingold", "GAT-08"], ["rheingold", "REL-08"]]);
  await w.write("rheingold", "s1");
  assert.match((await w.read("rheingold", "")).file, /rheingold\.md$/, "a blank item is the note without one");
});

test("AC1 negative: stale revision or another session -> no overwrite; the revision it read lets it through", async () => {
  const w = workspace();
  await w.write("rheingold", "s1");
  const before = w.text("rheingold");
  assert.match((await w.write("rheingold", "s2")).error ?? "", /Nothing was written\..*at revision 1 \(engineer, .*written by another session.*repeat with revision 1/);
  assert.match((await w.write("rheingold", "s2", { revision: 0 })).error ?? "", /at revision 1.*not 0/);
  assert.equal(w.text("rheingold"), before);
  const { revision } = await w.read("rheingold");
  assert.equal((await w.write("rheingold", "s2", { revision })).error, undefined);
  assert.match((await w.write("rheingold", "s3", { revision })).error ?? "", /at revision 2.*not 1/, "two who read the same: the second is told");
  assert.equal((await w.write("rheingold", "s2")).error, undefined, "a session replaces its own note");
  assert.match((await w.write("rheingold", "s2", { revision: 2 })).error ?? "", /at revision 3/, "a revision that is named has to be right");
  assert.match(w.text("rheingold"), /^revision: 3$/m);
});

test("AC1 negative: normalized slug collision -> no overwrite, not read as the other project", async () => {
  const w = workspace();
  await w.write("C", "s1", { item: "x" });
  await w.write("C", "s1");
  const before = w.text("c");
  assert.match((await w.write("C++", "s1")).error ?? "", /c\.md belongs to C, whose name makes the same file name/);
  assert.match((await w.write("C", "s1", { item: "x!" })).error ?? "", /c--x\.md belongs to C \/ x/);
  await w.write("X_Y", "s1", { item: "REL-08" });
  assert.match((await w.write("X-Y", "s1", { item: "REL-08" })).error ?? "", /belongs to X_Y/, "a sign that is no space or dash makes another name (review 1 F1)");
  assert.match((await w.write("X_Y", "s1", { item: "REL_08" })).error ?? "", /belongs to X_Y \/ REL-08/);
  assert.equal(w.text("c"), before);
  assert.match((await w.read("C++")).text, /No handoff note for C\+\+\. .*c\.md belongs to C,/);
  await w.write("Example App", "s1");
  assert.equal((await w.write("example-app", "s1")).error, undefined, "the same project in another spelling");
});

test("AC2: unique old project note -> readable with upgrade path", async () => {
  const w = workspace();
  writeFileSync(join(w.dir, "rheingold.md"), OLD);
  const old = await w.read("Rheingold");
  assert.deepEqual([old.text, old.revision], [OLD, 0], "words in its body are no front matter");
  assert.match((await w.write("rheingold", "s1")).error ?? "", /at revision 0/);
  assert.equal(w.text("rheingold"), OLD);
  await w.write("rheingold", "s1", { item: "REL-08" });
  assert.equal(w.text("rheingold"), OLD, "a new item leaves the old note");
  assert.equal((await w.write("rheingold", "s1", { revision: 0 })).error, undefined);
  assert.match(w.text("rheingold"), /^revision: 2$/m, "after the 1 of REL-08");
});

test("AC2 negative: missing link -> the previous note stays; a first note is saved and says it", async () => {
  const w = workspace();
  assert.deepEqual((await w.write("rheingold", "s1", { links: ["plan.md", "gone.md"] })).missingLinks, ["gone.md"]);
  const before = w.text("rheingold");
  assert.match((await w.write("rheingold", "s1", { links: ["plan.md", "gone.md"] })).error ?? "", /do not exist: gone\.md\. Correct them/);
  assert.equal(w.text("rheingold"), before);
  assert.equal((await w.write("rheingold", "s1", { links: ["plan.md"] })).error, undefined);
});

test("AC1 negative: a revision for a note that is not there -> nothing new beside the one it read (review 1 F2)", async () => {
  const w = workspace();
  await w.write("A", "s1", { item: "REL-08" });
  const { revision } = await w.read("A");
  assert.match((await w.write("A", "s2", { revision })).error ?? "", /There is no .*a\.md, so revision 1 is that of another note\. A has notes for: REL-08\. Repeat with the item/);
  assert.deepEqual(readdirSync(w.dir), ["a--rel-08.md"]);
  assert.equal((await w.write("A", "s2", { revision, item: "REL-08" })).error, undefined);
});

test("AC1 negative: the revision of one note -> does not replace another one of the project (review 2 F9)", async () => {
  const w = workspace();
  await w.write("A", "s1", { item: "REL-08" });
  const { revision } = await w.read("A");
  await w.write("A", "s3");
  const before = w.text("a");
  assert.match((await w.write("A", "s2", { revision })).error ?? "", /a\.md is at revision 2 .*not 1/);
  assert.equal(w.text("a"), before);
  await w.write("A", "s1", { item: "REL-08" });
  assert.equal((await w.read("A", "REL-08")).revision, 3);
  assert.match((await w.write("A", "s2", { revision: 3 })).error ?? "", /at revision 2/);
});

test("AC2: a note is found whatever the case of its file name or the letters of its project (review 2 F11, F12)", async () => {
  const w = workspace();
  writeFileSync(join(w.dir, "Rheingold.md"), OLD);
  const old = await w.read("rheingold");
  assert.deepEqual([old.text, old.warning], [OLD, undefined]);
  assert.equal(handoff.listOpenHandoffs(w.store).length, 1);
  await w.write("\u0130\u015E", "s1");
  assert.equal((await w.read("\u0130\u015E")).revision, 1);
  assert.equal((await w.write("\u0130\u015E", "s1")).error, undefined);
});

test("AC2 negative: iCloud copies and foreign files are no notes -> named, not offered, not replaced (review 1 F4, F5)", async () => {
  const w = workspace();
  await w.write("rheingold", "s1");
  writeFileSync(join(w.dir, "rheingold 2.md"), w.text("rheingold"));
  writeFileSync(join(w.dir, "memo.md"), "foreign\n");
  writeFileSync(join(w.dir, "z.md"), "---\ntype: memo\nproject: z\nstatus: open\n---\n");
  const note = await w.read("rheingold");
  assert.match(note.file, /rheingold\.md$/);
  assert.match(note.warning ?? "", /a copy of a note under another name: .*rheingold 2\.md/);
  assert.equal(handoff.listOpenHandoffs(w.store).length, 1);
  assert.match((await w.read("memo")).text, /No handoff note for memo\. .*memo\.md is no handoff note/);
  assert.match((await w.write("memo", "s1", { revision: 0 })).error ?? "", /memo\.md is no handoff note/);
  assert.equal(w.text("memo"), "foreign\n");
  assert.match((await w.read("z")).text, /No handoff note for z\. .*z\.md is no handoff note/, "a file of another type under the name of a project");
  assert.match((await w.write("z", "s1", { revision: 0 })).error ?? "", /z\.md is no handoff note/);
});

test("AC2 negative: a note that cannot be read is not replaced, not reported as missing and hides no choice (review 1 F3)", async () => {
  const w = workspace();
  await w.write("rheingold", "s1");
  await w.write("rheingold", "s1", { item: "B" });
  chmodSync(join(w.dir, "rheingold.md"), 0o000);
  assert.ok((await w.write("rheingold", "s1")).error);
  const seen = await w.read("rheingold");
  assert.deepEqual([seen.file, seen.items?.map((i) => i.item)], ["", ["B"]], "the readable one is offered, not taken");
  assert.match(seen.warning ?? "", /Cannot be read: .*rheingold\.md\. Tell the user/);
  assert.match((await w.read("rheingold", "")).warning ?? "", /Cannot be read/);
  assert.deepEqual(handoff.listOpenHandoffs(w.store).map((h) => h.progress), ["1/2", "cannot be read"]);
  chmodSync(join(w.dir, "rheingold--b.md"), 0o000);
  const listed = handoff.listOpenHandoffs(w.store).find((h) => h.item)!;
  assert.match((await w.read(listed.project, listed.item)).warning ?? "", /Cannot be read: .*rheingold--b\.md/, "what the list names can be asked for (review 2 F10)");
  chmodSync(join(w.dir, "rheingold--b.md"), 0o600);
  chmodSync(join(w.dir, "rheingold.md"), 0o600);
  assert.match(w.text("rheingold"), /^revision: 1$/m);
});

test("values with a line break stay values; an item without a letter or digit is named as the item (review 1 F6-F8)", async () => {
  const w = workspace();
  await w.write("rheingold", "s1", { item: "a\nstatus: done" });
  handoff.writeHandoff(w.store, createClock(), { project: "m", session: "s\nstatus: done", model: "m\nitem: fake", persona: "p\nstatus: done", task: "t", done: [], remaining: ["r"], next: "n" });
  assert.deepEqual(handoff.listOpenHandoffs(w.store).map((h) => [h.project, h.item]).sort(), [["m", undefined], ["rheingold", "a status: done"]]);
  assert.equal(w.text("rheingold--a-status-done").match(/^status:/gm)?.length, 1);
  assert.equal((await w.read("rheingold", "a\nstatus: done")).revision, 1);
  assert.match((await w.write("rheingold", "s1", { item: "++" })).error ?? "", /The item "\+\+" makes no file name.*such as REL-08/);
});
