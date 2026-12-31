/*
 * ---metadata---
 * type: test
 * @description: REL-11 AC3 (step file docs/active/rheingold/agent-reliability/agent-reliability-11.md, Q4 and Q5): a new signature has a real time in Berlin; an old bad date stops every stage move until the owner of its section signs a correction. Rules at a fixed time, and once through the real hook with its clock.
 * @layer: test
 * @depends: testkit/hooks/content-band.test.ts, testkit/hooks/adapters.test.ts, testkit/hooks/session-gate.test.ts
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: create (REL-11c)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkBand } from "./features/content-band/index.ts";
import { handle } from "./testkit/hooks/adapters.test.ts";
import { ROLES } from "./testkit/hooks/content-band.test.ts";
import { writeState } from "./testkit/hooks/session-gate.test.ts";

const sign = (persona: string, date: string, line = "") => `\`\`\`signature\npersona: ${persona}\nrole: r\nmodel: m\nstage: s\n${line && `${line}\n`}date: ${date}\n\`\`\`\n`;
const COPY = (...signed: string[]) => `### Copy\n\nThe caption.\n\n${signed.join("\n")}\n`;
const KLAUS = (...signed: string[]) => `### Notes / Social Media Manager\n\nSlot is free.\n\n${signed.join("\n")}\n`;
const KARL = (...signed: string[]) => `### Notes / Brand Manager\n\nOn brand.\n\n${signed.join("\n")}\n`;
const post = (stage: string, ...sections: string[]) => `# December\n\n## Post 03 (2026-12-09, Wed 12:00, single) . stage: ${stage}\n\n${sections.join("")}`;
/** 12:00 in Berlin on 1 December 2026. */
const NOON = Date.UTC(2026, 11, 1, 11, 0);
const OLD = "2026-12-01 09:00";
/** The refusal of one write, "" when it passes. */
const write = (persona: string, before: string, after: string, now = NOON) => {
  const verdict = checkBand(ROLES, before, after, persona, "Lizzy", undefined, now);
  return verdict.allow ? "" : verdict.reason;
};

test("AC3: recorded correction of invalid date -> legitimate next owner can move", () => {
  for (const date of ["soon", "zzz 2026", "2026-02-30 10:00", "2026-12-01 25:00", "01.12.2026 09:00", "2026-12-01 09:00 (Berlin)", "2027-05-01 10:00", "2026-11-12T18:27:99Z", "2026-11-12 18:27 +99:99", ""]) {
    const bad = date || "missing";
    const [old, fixed] = [COPY(sign("clara", date)), COPY(sign("clara", date), sign("clara", "2026-12-01 11:00", `corrects: ${bad}`))];
    const move = (copy: string) => write("klaus", post("assembled", copy, KLAUS(sign("klaus", OLD))), post("scheduled", copy, KLAUS(sign("klaus", OLD), sign("klaus", "2026-12-01 11:30"))));
    const refusal = move(old);
    assert.ok(refusal.includes(`Post 03: Copy has a signature with the date "${bad}"`) && refusal.includes(`the owner of that section (copywriter) adds a new signature there with the line "corrects: ${bad}"`), refusal);
    assert.equal(write("clara", post("assembled", old), post("assembled", fixed)), "", date);
    assert.equal(move(fixed), "", date);
  }
});

test("AC3: a correction is made at every stage, also in the edit of the move, and is no change of the closed text", () => {
  const [bad, note] = [sign("clara", "soon"), sign("clara", "2026-12-01 11:00", "corrects: soon")];
  assert.equal(write("clara", post("approved", COPY(bad)), post("approved", COPY(bad, note))), "");
  const own = sign("klaus", "later");
  assert.equal(write("klaus", post("assembled", KLAUS(own)), post("scheduled", KLAUS(own, sign("klaus", "2026-12-01 11:00", "corrects: later")))), "");
  const two = [sign("clara", "soon"), sign("clara", "later")];
  const half = COPY(...two, note);
  assert.match(write("klaus", post("assembled", half, KLAUS(sign("klaus", OLD))), post("scheduled", half, KLAUS(sign("klaus", OLD), sign("klaus", "2026-12-01 11:30")))), /with the date "later"/);
});

test("AC3 negative: unknown date or retroactive signature edit -> refused", () => {
  const before = post("copy", COPY(sign("clara", OLD)));
  const add = (date: string, now = NOON) => write("clara", before, post("copy", COPY(sign("clara", OLD), sign("clara", date))), now);
  for (const date of ["soon", "2026-12-01", "2026-12-01 11:00 (Berlin)", "2026-12-01 11:00 +01:00", "2026-12-01T11:00", "2026-13-01 11:00", "2026-11-31 11:00", "2026-12-01 24:00", "2026-12-01 9:00"]) assert.ok(add(date).includes(`the date "${date}" is no time in Berlin of the form YYYY-MM-DD HH:MM; it is now 2026-12-01 12:00 in Berlin`), date);
  assert.equal(add("2026-12-01 12:10"), "");
  assert.match(add("2026-12-01 12:11"), /lies ahead; it is now 2026-12-01 12:00 in Berlin/);
  assert.match(add("2026-12-01 14:00"), /lies ahead/, "the clock of a machine in Turkey");
  assert.match(add(`${OLD}\ndate: soon`), /the date "2026-12-01 09:00 and soon" is no time in Berlin/);
  const bad = COPY(sign("clara", "soon"));
  assert.match(write("clara", post("copy", bad), post("copy", COPY(sign("clara", OLD)))), /append-only/);
  for (const line of ["corrects: later", `corrects: ${OLD}`]) assert.match(write("clara", post("copy", bad), post("copy", COPY(sign("clara", "soon"), sign("clara", "2026-12-01 11:00", line)))), /names no bad date of an earlier signature in this section/);
  assert.match(write("karl", post("copy", bad), post("copy", bad, KARL(sign("karl", "2026-12-01 11:00", "corrects: soon")))), /names no bad date/, "only in the section it stands in");
  for (const [date, why] of [["2026-12-01 15:00", "lies ahead"], ["soon", "is no time in Berlin"]]) assert.ok(write("klaus", post("assembled", KARL(sign("karl", "2026-12-01 10:00")), KLAUS(sign("klaus", OLD))), post("scheduled", KARL(sign("karl", "2026-12-01 10:00")), KLAUS(sign("klaus", OLD), sign("klaus", date)))).includes(`Notes / Social Media Manager: the date "${date}" ${why}`), "a new bad date is refused, not corrected");
});

test("AC3: the hours Berlin loses in March and has twice in October", () => {
  const add = (date: string, now: number) => write("clara", post("copy", COPY(sign("clara", OLD))), post("copy", COPY(sign("clara", OLD), sign("clara", date))), now);
  assert.match(add("2027-03-28 02:30", Date.UTC(2027, 3, 1)), /is no time in Berlin/);
  assert.equal(add("2027-03-28 03:30", Date.UTC(2027, 3, 1)), "");
  assert.equal(add("2027-10-31 02:55", Date.UTC(2027, 9, 31, 0, 55)), "", "first time");
  assert.equal(add("2027-10-31 02:55", Date.UTC(2027, 9, 31, 1, 55)), "", "second time");
});

test("AC3: old forms still count: an offset as its time in Berlin, a day alone as its end", () => {
  const move = (karl: string, klaus: string, now = NOON) => write("klaus", post("assembled", KARL(sign("karl", karl)), KLAUS(sign("klaus", "2026-11-01 09:00"))), post("scheduled", KARL(sign("karl", karl)), KLAUS(sign("klaus", "2026-11-01 09:00"), sign("klaus", klaus))), now);
  assert.equal(move("2026-11-12 21:27 +03:00", "2026-11-12 19:27"), "");
  assert.match(move("2026-11-12 21:27 +03:00", "2026-11-12 19:26"), /sign the move/);
  assert.match(move("2026-11-12T18:27Z", "2026-11-12 19:26"), /sign the move/);
  assert.match(move("2026-11-30", "2026-11-30 23:58"), /sign the move/);
  assert.equal(move("2026-11-30", "2026-12-01 00:01"), "");
  assert.match(move("2026-12-01", "2026-12-01 12:00"), /sign the move/, "today, alone: its end is still to come, which is no bad date");
  assert.match(move("2026-12-02", "2026-12-01 12:00"), /corrects: 2026-12-02/, "tomorrow is one");
  assert.equal(move("1970-01-01T00:00Z", OLD), "");
  const midnight = Date.UTC(2026, 11, 1, 23, 0);
  assert.match(move("2026-12-02", "2026-12-01 23:59", midnight - 60_000), /corrects: 2026-12-02/, "until its first minute");
  assert.match(move("2026-12-02", "2026-12-02 00:00", midnight), /sign the move/);
});

test("AC3 negative: a corrected signature stays out, also when its time has come", () => {
  const klaus = KLAUS(sign("klaus", "2026-12-01 12:30"), sign("klaus", "2026-12-01 12:00", "corrects: 2026-12-01 12:30"));
  const copy = COPY(sign("clara", "2026-12-01 12:15"));
  for (const minutes of [15, 21, 90]) assert.match(write("klaus", post("assembled", copy, klaus), post("scheduled", copy, klaus), NOON + minutes * 60_000), /sign the move/, String(minutes));
});

test("AC3 negative: a second date in an old signature or Windows line ends hide no bad date", () => {
  const move = (copy: string, ends: string) => write("klaus", post("assembled", copy, KLAUS(sign("klaus", OLD))).replaceAll("\n", ends), post("scheduled", copy, KLAUS(sign("klaus", OLD), sign("klaus", "2026-12-01 11:30"))).replaceAll("\n", ends));
  assert.match(move(COPY(sign("clara", `soon\ndate: ${OLD}`)), "\n"), /"corrects: soon and 2026-12-01 09:00"/);
  assert.match(move(COPY(sign("clara", "soon")), "\r\n"), /"corrects: soon"/);
  for (const date of [`soon\ndate: ${OLD}`, `\ndate: ${OLD}`, "soon\ndate:"]) {
    const line = /"(corrects: [^"]*)"/.exec(move(COPY(sign("clara", date)), "\n"))?.[1] ?? "none";
    const fixed = COPY(sign("clara", date), sign("clara", "2026-12-01 11:00", line));
    assert.equal(write("clara", post("assembled", COPY(sign("clara", date))), post("assembled", fixed)), "", `the line the hook asks for: ${line}`);
    assert.equal(move(fixed, "\n"), "");
  }
  assert.equal(move(COPY(sign("clara", OLD)), "\r\n"), "");
});

test("AC3: the live hook judges by its own clock", () => {
  const root = mkdtempSync(join(tmpdir(), "rel11c-"));
  mkdirSync(join(root, ".agents/personas/clara"), { recursive: true });
  writeFileSync(join(root, ".agents/personas/clara/identity.md"), "---\nname: clara\n---\n");
  const path = join(root, "VAULT/3-Agency/LinkedIn/ExampleBrand/3-Content/2026-12/2026-12-content.md");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, post("copy", COPY(sign("clara", OLD))));
  const session_id = `rel11c-${randomUUID()}`;
  writeState(session_id, { persona: "elizabeth", begun: { provider: "p", model: "m" } });
  const berlin = (minutes: number) => new Date(Date.now() + minutes * 60_000).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 16);
  const add = (date: string) => {
    const out = handle(root, { hook_event_name: "PreToolUse", session_id, cwd: root, agent_id: "a", agent_type: "clara", tool_name: "Write", tool_input: { file_path: path, content: post("copy", COPY(sign("clara", OLD), sign("clara", date))) } });
    return out.kind === "verdict" && !out.verdict.allow ? out.verdict.reason : "";
  };
  assert.equal(add(berlin(0)), "");
  assert.match(add(berlin(180)), /lies ahead; it is now \d{4}-/);
});
