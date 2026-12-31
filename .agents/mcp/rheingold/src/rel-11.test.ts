/*
 * ---metadata---
 * type: test
 * @description: REL-11 AC1 (step file docs/active/rheingold/agent-reliability/agent-reliability-11.md) through the real hook rules on a temporary agency folder with two brands: the text is closed after the first approval, and "approve P03" means one brand, one month and one text.
 * @layer: test
 * @depends: testkit/hooks/adapters.test.ts, testkit/hooks/session-gate.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (REL-11a)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { readState, writeState } from "./testkit/hooks/session-gate.test.ts";

const ROLE: Record<string, string> = { elizabeth: "Creative Director", clara: "Copywriter", lion: "Art Director", klaus: "Social Media Manager", karl: "Brand Manager" };
const sign = (persona: string, time: string, verdict = "") => `\`\`\`signature\npersona: ${persona}\nrole: ${ROLE[persona]}\nmodel: m\nstage: s\n${verdict && `verdict: ${verdict}\n`}date: 2026-12-01 ${time}\n\`\`\`\n`;
const LINKEDIN = "LinkedIn/ExampleBrand/3-Content/2026-12/2026-12-content.md";
const INSTAGRAM = "Instagram/Kraftreich/3-Content/2026-12/2026-12-content.md";
const CLOSED = /the text is closed from lizzy-gate on/;

/** Post 03 with every section, at a stage. */
const file = (stage: string) => `---\ntype: content\n---\n# December\n\n## Post 03 (2026-12-09, Wed 12:00, single) . stage: ${stage}\n\n![one](assets/a.jpg)\n\n### Assets\n\na.jpg\n\n${sign("lion", "09:00")}\n### Copy\n\nThe caption.\n\n${sign("clara", "10:00")}\n### Notes / Brand Manager\n\nOn brand.\n\n${sign("karl", "11:00", "approved")}\n### Notes / Lizzy\n\nGood.\n\n${sign("elizabeth", "12:00", "approved")}\n### Notes / Social Media Manager\n\nSlot is free.\n\n${sign("klaus", "08:00")}`;

function agency(...stages: Array<[string, string]>) {
  const root = mkdtempSync(join(tmpdir(), "rel11-"));
  for (const id of Object.keys(ROLE)) {
    mkdirSync(join(root, ".agents/personas", id), { recursive: true });
    writeFileSync(join(root, ".agents/personas", id, "identity.md"), `---\nname: ${id}\n---\n`);
  }
  const at = (name: string) => join(root, "VAULT/3-Agency", name);
  for (const [name, stage] of stages) {
    mkdirSync(dirname(at(name)), { recursive: true });
    writeFileSync(at(name), file(stage));
  }
  const session_id = `rel11-${randomUUID()}`;
  writeState(session_id, { persona: "elizabeth", begun: { provider: "p", model: "m" } });
  /** One edit of a persona; it lands on disk when the hook lets it through. Returns the refusal. */
  const edit = (name: string, persona: string, ...changes: Array<[string, string]>) => {
    const before = readFileSync(at(name), "utf8");
    const content = changes.reduce((text, [from, to]) => (assert.ok(text.includes(from), from), text.replace(from, () => to)), before);
    const out = handle(root, { hook_event_name: "PreToolUse", session_id, cwd: root, tool_name: "Write", tool_input: { file_path: at(name), content }, ...(persona === "elizabeth" ? {} : { agent_id: "a", agent_type: persona }) });
    if (out.kind === "verdict" && !out.verdict.allow) return out.verdict.reason;
    writeFileSync(at(name), content);
    return "";
  };
  return {
    at, edit, session_id,
    say: (prompt: string) => { const out = handle(root, { hook_event_name: "UserPromptSubmit", session_id, prompt }); return out.kind === "context" ? out.text ?? "" : ""; },
    /** A stage move, signed in the notes of the mover. */
    move: (name: string, persona: string, from: string, to: string, time: string, verdict = "") => {
      const notes = `### Notes / ${persona === "elizabeth" ? "Lizzy" : ROLE[persona]}\n`;
      const own = readFileSync(at(name), "utf8").split(notes)[1].split("\n### ")[0];
      return edit(name, persona, [`stage: ${from}`, `stage: ${to}`], [own, `${own.trimEnd()}\n\nMoved.\n\n${sign(persona, time, verdict)}`]);
    }
  };
}
const caption = (time: string): [string, string] => [`The caption.\n\n${sign("clara", "10:00")}`, `The caption.\n\n${sign("clara", "10:00")}\nAnother caption.\n\n${sign("clara", time)}`];

test("AC1: approved caption edit -> refused until the post is sent back, then reviewed and approved again", () => {
  const a = agency([LINKEDIN, "approved"]);
  assert.match(a.edit(LINKEDIN, "clara", caption("13:00")), CLOSED);
  assert.equal(a.move(LINKEDIN, "elizabeth", "approved", "brand-review", "13:00"), "");
  assert.equal(a.edit(LINKEDIN, "clara", caption("14:00")), "");
  assert.match(a.move(LINKEDIN, "karl", "brand-review", "lizzy-gate", "15:00"), /needs a Brand Manager signature with verdict: approved/, "the verdict of before is not enough");
  assert.equal(a.move(LINKEDIN, "karl", "brand-review", "lizzy-gate", "15:00", "approved"), "");
  assert.equal(a.move(LINKEDIN, "elizabeth", "lizzy-gate", "master", "16:00", "approved"), "");
  assert.match(a.move(LINKEDIN, "elizabeth", "master", "approved", "17:00"), /own approval in this turn/);
  a.say("approve P03");
  assert.equal(a.move(LINKEDIN, "elizabeth", "master", "approved", "17:00"), "");
});

test("AC1: from lizzy-gate on copy, assets and embedded files are closed, notes and slot are not", () => {
  for (const stage of ["lizzy-gate", "master", "approved", "queued", "published"]) {
    const a = agency([LINKEDIN, stage]);
    assert.match(a.edit(LINKEDIN, "clara", caption("13:00")), CLOSED, stage);
    const [embed, section] = [a.edit(LINKEDIN, "lion", ["assets/a.jpg", "../5-Archive/a.jpg"]), a.edit(LINKEDIN, "lion", [`a.jpg\n\n${sign("lion", "09:00")}`, `b.jpg\n\n${sign("lion", "09:00")}\n${sign("lion", "13:00")}`])];
    if (stage === "published") assert.deepEqual([embed, section], ["", ""], "the archive move after publication");
    else for (const refusal of [embed, section]) assert.match(refusal, CLOSED, stage);
    assert.equal(a.edit(LINKEDIN, "klaus", ["Slot is free.\n", `Buffer took it.\n`], [sign("klaus", "08:00"), `${sign("klaus", "08:00")}\n${sign("klaus", "13:00")}`]), "", stage);
    assert.equal(a.edit(LINKEDIN, "klaus", ["Wed 12:00", "Thu 08:30"]), "", stage);
    assert.equal(a.edit(LINKEDIN, "clara", [sign("clara", "10:00"), `${sign("clara", "10:00")}\n${sign("clara", "13:30")}`]), "", "a signature changes no text");
  }
  const early = agency([LINKEDIN, "brand-review"]);
  assert.equal(early.edit(LINKEDIN, "clara", caption("13:00")), "");
});

test("AC1 negative: same post ID in another brand -> no inherited approval", () => {
  const NOVEMBER = LINKEDIN.replaceAll("2026-12", "2026-11");
  const a = agency([LINKEDIN, "master"], [INSTAGRAM, "master"], [NOVEMBER, "published"]);
  const go = (name: string) => a.move(name, "elizabeth", "master", "approved", "13:00");
  assert.match(a.say("approve P03"), /post 3 is not open: it stands at master in Instagram\/Kraftreich 2026-12 and LinkedIn\/ExampleBrand 2026-12\. Ask .* as "approve Instagram Kraftreich 2026-12 P03"/);
  for (const name of [LINKEDIN, INSTAGRAM]) assert.match(go(name), /not for this brand, month and text/);
  assert.match(a.say("ok, approve LinkedIn P03"), /approved post 3 of LinkedIn\/ExampleBrand 2026-12 .*with the text it has now/);
  assert.match(go(INSTAGRAM), /not for this brand, month and text/);
  assert.equal(go(LINKEDIN), "");
  assert.match(a.say("approve kraftreich 2026-12 P03"), /post 3 of Instagram\/Kraftreich 2026-12/);
  a.say("and now the next one");
  assert.match(go(INSTAGRAM), /own approval in this turn/, "one turn only");
  assert.match(a.say("approve LinkedIn 2026-11 P03"), /post 3 is not open: none stands at master in linkedin 2026-11/);
  const m = agency([LINKEDIN, "master"], [NOVEMBER, "master"]);
  assert.match(m.say("approve LinkedIn 2026-11 P03"), /post 3 of LinkedIn\/ExampleBrand 2026-11/);
  assert.match(m.move(LINKEDIN, "elizabeth", "master", "approved", "13:00"), /not for this brand, month and text/, "the same text in another month");
  assert.match(a.say("approve LinkedIn P03"), /post 3 is not open: none stands at master in linkedin/);
});

test("AC1 negative: another text than the one approved, or a file nobody can read, opens nothing", () => {
  const a = agency([LINKEDIN, "master"], [INSTAGRAM, "copy"]);
  assert.match(a.say("approve P03"), /post 3 of LinkedIn/, "the other brand's post is not at master");
  writeFileSync(a.at(LINKEDIN), readFileSync(a.at(LINKEDIN), "utf8").replace("The caption.", "Changed by a shell."));
  assert.match(a.move(LINKEDIN, "elizabeth", "master", "approved", "13:00"), /not for this brand, month and text/);
  chmodSync(a.at(INSTAGRAM), 0o000);
  assert.match(a.say("approve P03"), /post 3 is not open: Instagram\/Kraftreich 2026-12 cannot be read or has it twice/);
  assert.deepEqual(readState(a.session_id).approvedTexts ?? [], []);
  assert.match(a.say("approve LinkedIn P03"), /approved post 3 of LinkedIn/);
  a.say("approve P03, then approve Instagram P04");
  assert.deepEqual(readState(a.session_id).approvedTexts ?? [], [], "Instagram belongs to P04, and P03 is still unclear");
  chmodSync(a.at(INSTAGRAM), 0o644);
  assert.match(a.say("approve P03, then approve Instagram P04"), /approved post 3 of LinkedIn/, "Instagram belongs to P04");
  for (const prompt of ["do not approve LinkedIn P03", "approve LinkedIn P03?", 'he said "approve LinkedIn P03"', "approve P04, then approve LinkedIn P03"]) {
    a.say(prompt);
    assert.deepEqual(readState(a.session_id).approvedTexts ?? [], [], prompt);
  }
});

test("AC1: no way around the closed text: doubled or lost posts, text in a signature, a change in the same write, the way back after publication", () => {
  const a = agency([LINKEDIN, "approved"]);
  const copy = (id: string) => file("approved").slice(file("approved").indexOf("## Post 03")).replace("Post 03", `Post ${id}`);
  for (const id of ["03", "3"]) assert.match(a.edit(LINKEDIN, "clara", ["## Post 03", `${copy(id)}\n## Post 03`]), /Post 3 stands more than once/);
  assert.match(a.edit(LINKEDIN, "elizabeth", ["## Post 03", "## post 03"], ["The caption.", "Another."]), /may not vanish or lose its heading/);
  assert.match(a.edit(LINKEDIN, "clara", [sign("clara", "10:00"), `${sign("clara", "10:00")}\n${sign("clara", "13:00").replace("date:", "Caption: another\ndate:")}`]), CLOSED);
  assert.match(a.edit(LINKEDIN, "elizabeth", ["assets/a.jpg", "assets/b.jpg"], ["stage: approved", "stage: brand-review"]), /embedded assets may not change/);
  const p = agency([LINKEDIN, "published"]);
  assert.match(p.move(LINKEDIN, "elizabeth", "published", "queued", "13:00"), /was published, so it may not go back to queued/);
  assert.equal(p.move(LINKEDIN, "elizabeth", "published", "brand-review", "13:00"), "");
  const twice = agency([LINKEDIN, "master"]);
  writeFileSync(twice.at(LINKEDIN), `${file("master")}\n${copy("3").replace("stage: approved", "stage: master")}`);
  assert.match(twice.say("approve P03"), /not open: .*has it twice/);
});

test("AC1: an approval is new in the write that makes the move, whatever its time", () => {
  const a = agency([LINKEDIN, "brand-review"]);
  const NEW = /needs a new signature with verdict: approved in the same edit/;
  const bare = (persona: string, from: string, to: string) => a.edit(LINKEDIN, persona, [`stage: ${from}`, `stage: ${to}`]);
  const signAgain = (persona: string, time: string, section = persona, verdict = "approved") => a.edit(LINKEDIN, persona, [sign(section, time, verdict), `${sign(section, time, verdict)}\n${sign(persona, "15:00", "approved")}`]);
  assert.match(bare("karl", "brand-review", "lizzy-gate"), NEW, "Karl's old approval");
  assert.equal(signAgain("karl", "11:00"), "");
  assert.equal(a.edit(LINKEDIN, "lion", ["assets/a.jpg", "assets/new.jpg"]), "", "an embedded file has no signature that could tell its time");
  assert.match(bare("karl", "brand-review", "lizzy-gate"), NEW);
  assert.equal(a.move(LINKEDIN, "karl", "brand-review", "lizzy-gate", "15:00", "approved"), "");
  assert.equal(signAgain("elizabeth", "09:00", "lion", ""), "", "Lizzy signs the assets, not the post");
  assert.match(bare("elizabeth", "lizzy-gate", "master"), NEW);
  assert.match(a.move(LINKEDIN, "elizabeth", "lizzy-gate", "master", "16:00"), /master needs a .* signature with verdict: approved/);
  assert.equal(a.move(LINKEDIN, "elizabeth", "lizzy-gate", "master", "16:00", "approved"), "");
  assert.equal(a.move(LINKEDIN, "elizabeth", "master", "lizzy-gate", "17:00"), "", "one step back: the text was closed all along");
});
