/*
 * ---metadata---
 * type: test
 * @description: REL-11 AC2 (step file docs/active/rheingold/agent-reliability/agent-reliability-11.md, Q3) through the real hook rules on a temporary agency folder: a post taken back from the Buffer queue is on hold with its Buffer id until the Social Media Manager signs the release in the write that queues it again.
 * @layer: test
 * @depends: testkit/hooks/adapters.test.ts, testkit/hooks/session-gate.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (REL-11b)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { writeState } from "./testkit/hooks/session-gate.test.ts";

const [CHANNEL, ORG, OLD, QUEUED, ASSET, NEXT] = ["c", "d", "1", "2", "a", "3"].map((digit) => digit.repeat(24));
const NOTES: Record<string, string> = { elizabeth: "Notes / Lizzy", clara: "Copy", klaus: "Notes / Social Media Manager", karl: "Notes / Brand Manager" };
const sign = (persona: string, time: string, line = "") => `\`\`\`signature\npersona: ${persona}\nrole: r\nmodel: m\nstage: s\n${line && `${line}\n`}date: 2026-12-01 ${time}\n\`\`\`\n`;
const section = (persona: string, text: string, time: string, line = "") => `### ${NOTES[persona]}\n\n${text}\n\n${sign(persona, time, line)}\n`;
const OK = "verdict: approved";
/** Post 03 as Klaus leaves it in the queue: his notes name the channel, an older entry, the queued one and an asset. */
const BUFFER = `Buffer channel id ${CHANNEL} (organization "My Organization" ${ORG}).\nBuffer post id: ${OLD}, deleted.\nBuffer post id: ${QUEUED}, image asset ${ASSET}.`;
const file = (stage: string, notes = BUFFER) => `---\ntype: content\n---\n# December\n\n## Post 03 (2026-12-09, Wed 12:00, single) . stage: ${stage}\n\n${section("clara", "The caption.", "08:00")}${section("karl", "On brand.", "09:00", OK)}${section("elizabeth", "Good.", "10:00", OK)}${section("klaus", notes, "11:00")}`;

function agency(stage: string, notes?: string) {
  const root = mkdtempSync(join(tmpdir(), "rel11b-"));
  for (const id of Object.keys(NOTES)) {
    mkdirSync(join(root, ".agents/personas", id), { recursive: true });
    writeFileSync(join(root, ".agents/personas", id, "identity.md"), `---\nname: ${id}\n---\n`);
  }
  const path = join(root, "VAULT/3-Agency/LinkedIn/ExampleBrand/3-Content/2026-12/2026-12-content.md");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, file(stage, notes));
  const session_id = `rel11b-${randomUUID()}`;
  writeState(session_id, { persona: "elizabeth", begun: { provider: "p", model: "m" } });
  let minute = 10;
  /** One write of a persona: new text and a new signature (with `line` in it) at the end of a section (`at: ""` for none), and a stage move. Returns the refusal; an allowed write lands on disk. */
  const write = (persona: string, move: string, line = "", { text = "Noted.", at = NOTES[persona], drop = "" as string | RegExp } = {}) => {
    const [from, to] = move.split(" > ");
    const parts = readFileSync(path, "utf8").replace(drop, "").split(/^(?=### )/m).map((part) => (part.startsWith(`### ${at}\n`) ? `${part.trimEnd()}\n\n${text}\n\n${sign(persona, `12:${++minute}`, line)}\n` : part));
    const content = to ? parts.join("").replace(`stage: ${from}`, `stage: ${to}`) : parts.join("");
    const out = handle(root, { hook_event_name: "PreToolUse", session_id, cwd: root, tool_name: "Write", tool_input: { file_path: path, content }, ...(persona === "elizabeth" ? {} : { agent_id: "a", agent_type: persona }) });
    if (out.kind === "verdict" && !out.verdict.allow) return out.verdict.reason;
    writeFileSync(path, content);
    return "";
  };
  return { write, say: (prompt: string) => handle(root, { hook_event_name: "UserPromptSubmit", session_id, prompt }), approve: () => {
    assert.equal(write("karl", "brand-review > lizzy-gate", OK), "");
    assert.equal(write("elizabeth", "lizzy-gate > master", OK), "");
    handle(root, { hook_event_name: "UserPromptSubmit", session_id, prompt: "approve P03" });
    assert.equal(write("elizabeth", "master > approved"), "");
  } };
}
const HOLD = `hold: buffer ${QUEUED}`;
const RELEASED = `released: buffer ${QUEUED}`;

test("AC2: queued material change -> visible hold and affected queue ID, then a signed release", () => {
  const a = agency("queued");
  const refusal = a.write("elizabeth", "queued > brand-review");
  assert.match(refusal, new RegExp(`Post 03: queued -> brand-review needs one new signature in Notes / Lizzy with the line "${HOLD}"`));
  for (const id of [CHANNEL, ORG, OLD, ASSET]) assert.ok(!refusal.includes(id), "only the entry in the queue is named");
  assert.equal(a.write("elizabeth", "queued > brand-review", HOLD), "");
  assert.equal(a.write("clara", "", "", { text: "Another caption." }), "");
  a.approve();
  assert.match(a.write("klaus", "approved > queued"), new RegExp(`Post 03: on hold, Buffer had the old text as ${QUEUED}.*with the line "${RELEASED}"`));
  assert.equal(a.write("klaus", "approved > queued", RELEASED, { text: `Buffer post id ${NEXT}, the old entry is deleted.` }), "");
  assert.match(a.write("elizabeth", "queued > copy", HOLD), new RegExp(`with the line "hold: buffer ${NEXT}"`), "a second time it is the new entry");
  assert.equal(a.write("elizabeth", "queued > copy", `hold: buffer ${NEXT}`), "");
});

test("AC2: every way back from the queue is a hold, and a post without one is queued and published as before", () => {
  for (const to of ["approved", "lizzy-gate", "copy"]) assert.match(agency("queued").write("elizabeth", `queued > ${to}`), /needs one new signature in Notes \/ Lizzy/, to);
  const a = agency("queued");
  assert.equal(a.write("elizabeth", "queued > approved", HOLD), "");
  assert.match(a.write("klaus", "approved > queued"), /on hold/, "without a changed text too");
  assert.equal(a.write("klaus", "approved > queued", RELEASED), "");
  assert.match(a.write("elizabeth", "queued > approved"), /needs one new signature/, "the hold of before is used up");
  assert.equal(a.write("elizabeth", "queued > approved", HOLD), "", "the same entry can be held again");
  assert.match(a.write("klaus", "approved > queued"), /on hold/, "and the release of before opens nothing");
  assert.equal(a.write("klaus", "approved > queued", RELEASED), "");
  assert.equal(a.write("klaus", "queued > published"), "");
  assert.equal(a.write("elizabeth", "published > brand-review"), "", "Buffer has sent it, there is nothing to hold");
  a.approve();
  assert.equal(a.write("klaus", "approved > queued"), "", "a hold that was released is over");
  const plain = agency("approved");
  assert.equal(plain.write("klaus", "approved > queued"), "");
  assert.equal(plain.write("klaus", "queued > published"), "");
});

test("AC2 negative: old approval -> cannot authorize changed text, nor a release", () => {
  const a = agency("queued");
  a.say("approve P03");
  assert.equal(a.write("elizabeth", "queued > master", `${OK}\n${HOLD}`), "", "back to master stands with her verdict");
  assert.match(a.write("elizabeth", "master > approved"), /own approval in this turn|not for this brand, month and text/, "it was said while the post was queued");
  assert.equal(a.write("elizabeth", "master > brand-review"), "");
  assert.equal(a.write("clara", "", "", { text: "Another caption." }), "");
  assert.match(a.write("karl", "brand-review > lizzy-gate"), /needs a Brand Manager signature|needs a new signature/);
  a.approve();
  assert.match(a.write("klaus", "approved > queued"), /on hold/, "the new approval does not release Buffer either");
});

test("AC2 negative: another id, form, place or time of the two lines counts for nothing", () => {
  const a = agency("queued");
  for (const line of [`hold: buffer ${OLD}`, `hold: buffer ${CHANNEL}`, `hold: ${QUEUED}`, "hold: buffer", "hold: yes", RELEASED]) assert.match(a.write("elizabeth", "queued > approved", line), /Post 03: .*(needs one new signature|stands only in a signature of)/, line);
  assert.match(a.write("elizabeth", "", HOLD), /a hold is signed only in the write that takes a queued post back/);
  assert.match(a.write("klaus", "", RELEASED), /a release is signed only in the write that moves a held post/, "none can be kept for later");
  assert.match(a.write("klaus", "", HOLD), /"hold: buffer <id>" stands only in a signature of Notes \/ Lizzy/);
  assert.equal(a.write("elizabeth", "queued > approved", HOLD), "");
  assert.match(a.write("klaus", "", RELEASED), /a release is signed only in the write/);
  assert.match(a.write("elizabeth", "", "", { drop: `${HOLD}\n` }), /earlier signature blocks are append-only/, "nobody takes the hold away");
  for (const line of [`released: buffer ${OLD}`, "released: yes"]) assert.match(a.write("klaus", "approved > queued", line), /on hold/, line);
  assert.equal(a.write("klaus", "approved > queued", RELEASED), "");
});

test("AC2: a queued post whose notes name no Buffer post id waits for the Social Media Manager", () => {
  const a = agency("queued", `Buffer channel id ${CHANNEL}. In the queue.`);
  assert.match(a.write("elizabeth", "queued > copy", HOLD), /names no Buffer post id; the Social Media Manager notes it first/);
  assert.equal(a.write("klaus", "", "", { text: `Verified in Buffer: Buffer id ${QUEUED}.` }), "");
  assert.equal(a.write("elizabeth", "queued > copy", HOLD), "");
});

test("AC2 negative: a held post does not vanish, and an incomplete or contradictory signature neither holds nor releases", () => {
  const a = agency("queued");
  const half = (line: string, persona: string) => ({ text: `\`\`\`signature\npersona: ${persona}\n${line}\n\`\`\`` });
  assert.match(a.write("elizabeth", "queued > brand-review", "", half(HOLD, "elizabeth")), /signature lacks role, model, stage, date/);
  assert.match(a.write("elizabeth", "queued > brand-review", `hold: buffer ${OLD}\n${HOLD}`), /needs one new signature/);
  assert.equal(a.write("elizabeth", "queued > brand-review", HOLD), "");
  for (const drop of [/## Post 03[\s\S]*/, "## "]) assert.match(a.write("elizabeth", "", "", { drop, at: "" }), new RegExp(`Post 03: on hold, Buffer had the old text as ${QUEUED}; the post may not vanish`));
  a.approve();
  assert.match(a.write("klaus", "approved > queued", "", half(RELEASED, "klaus")), /signature lacks role, model, stage, date/);
  assert.match(a.write("klaus", "approved > queued", `released: buffer ${OLD}\n${RELEASED}`), /on hold/);
  assert.equal(a.write("klaus", "approved > queued", RELEASED), "");
});

test("AC2: the first refusal of a bare move already names the line and the id; an older id in other words is not taken for the entry", () => {
  const a = agency("queued", `Buffer post id ${QUEUED} queued.\nPrevious post id ${OLD} deleted.`);
  assert.match(a.write("elizabeth", "queued > brand-review", "", { at: "" }), new RegExp(`"${HOLD}"`));
  assert.match(a.write("clara", "queued > brand-review", "", { at: "" }), /clara may not move/);
  assert.equal(a.write("elizabeth", "queued > brand-review", HOLD), "");
  a.approve();
  assert.match(a.write("klaus", "approved > queued", "", { at: "" }), new RegExp(`"${RELEASED}"`));
  const old = agency("queued", `queued in Buffer, post id ${QUEUED}, status scheduled`);
  assert.equal(old.write("elizabeth", "queued > copy", HOLD), "", "the form of the November files");
});
