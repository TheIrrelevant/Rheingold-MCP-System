/*
 * ---metadata---
 * type: test
 * @description: GAT-01 trusted approvals (ADR 0022 decision 1): every permission phrase only as the user's direct command (AC1), architecture status only from real front matter with a one-turn grant (AC2).
 * @depends: kernel/approval.ts, features/generate, features/profile-lock, features/content-band, features/arch, features/session, features/spawn, infra/fakes.ts
 * last-updated: 2026-12-31
 * last-model: claude-opus-5-6
 * last-change: Pi is gone
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkApproval, checkNewRepo, onArchPrompt } from "./features/arch/logic.ts";
import { approvedIds } from "./features/content-band/index.ts";
import { onGeneratePrompt } from "./features/generate/logic.ts";
import { onProfilePrompt } from "./features/profile-lock/index.ts";
import { createSessionStore, isEndRequest } from "./features/session/index.ts";
import { commandedSwitch } from "./features/spawn/index.ts";
import { memoryTempStore } from "./infra/fakes.ts";
import { createPaths } from "./infra/paths.ts";
import { approvalTargets, userText } from "./kernel/index.ts";
import { HAND_BACK } from "./testkit/prompts.test.ts";

const store = () => createSessionStore(memoryTempStore());
const LOCK = { dir: "knowledge/profile", userName: "the user" };

/** Each permission the prompt opens, by name. */
function grants(prompt: string): string[] {
  const session = store();
  const open: [string, unknown][] = [
    ["generate", onGeneratePrompt(session, "the user", "s", prompt)],
    ["profile", onProfilePrompt(session, LOCK, "s", prompt)],
    ["post", approvedIds(prompt).length > 0],
    ["architecture", onArchPrompt(session, "the user", "s", prompt)],
    ["route", commandedSwitch(prompt)],
    ["end", isEndRequest(prompt)]
  ];
  return open.filter(([, value]) => Boolean(value)).map(([name]) => name);
}

const PHRASES: Record<string, string> = {
  generate: "go generate",
  profile: "profile unlock",
  post: "approve P03",
  architecture: "approve architecture",
  route: "GPT -> openrouter",
  end: "session end"
};

test("AC1: approve EDT-06 -> only EDT-06", () => {
  assert.deepEqual(approvalTargets("approve EDT-06"), ["EDT-06"]);
  assert.deepEqual(approvalTargets("ok, approve EDT-06, not EDT-07"), ["EDT-06"]);
  assert.deepEqual(grants("approve EDT-06"), [], "a step id opens no post, architecture or other permission");
});

test("AC1: each phrase as a direct command opens exactly its own permission", () => {
  for (const [name, phrase] of Object.entries(PHRASES)) {
    for (const prompt of [phrase, `ok, ${phrase}`, `tamam ${phrase}`, `L\u00fctfen ${phrase}`, `Tamam.\n${phrase}`, `${phrase}, but do not touch the cover`]) {
      assert.deepEqual(grants(prompt), [name], prompt);
    }
  }
  assert.deepEqual(approvedIds("approve P03 and P04"), ["3", "4"]);
  assert.deepEqual(commandedSwitch("GPT'yi OpenRouter ile ba\u015flat, tavan 5 dolar"), { family: "GPT", route: "openrouter" });
  assert.deepEqual(commandedSwitch("switch Claude to codex"), { family: "Claude", route: "codex" });
});

test("AC1: negated, conditional, pasted, quoted, fenced or child text containing approve P03 -> no grant", () => {
  const shapes: Record<string, (phrase: string) => string> = {
    negated: (p) => `do not ${p}`,
    "negated with an apostrophe": (p) => `don\u2019t ${p}`,
    "negated in Turkish": (p) => `${p} yapma`,
    "negated earlier in the sentence": (p) => `not now, ${p}`,
    conditional: (p) => `${p} if the tests pass`,
    "condition first": (p) => `when the review is done, ${p}`,
    question: (p) => `${p}?`,
    quoted: (p) => `the message "${p}" appeared`,
    "curly quotes": (p) => `\u201c${p}\u201d`,
    "inline code": (p) => `\`${p}\``,
    fenced: (p) => `look:\n\`\`\`\n${p}\n\`\`\``,
    "open fence": (p) => `look:\n\`\`\`\n${p}`,
    blockquote: (p) => `> ${p}`,
    "table row": (p) => `| ${p} | opens it |`,
    pasted: (p) => `<pasted_content id="a1">\n${p}\n</pasted_content>`,
    reported: (p) => `the user writes: ${p}`,
    "inside a sentence": (p) => `the reader knows ${p} already`
  };
  for (const phrase of Object.values(PHRASES)) {
    for (const [name, shape] of Object.entries(shapes)) assert.deepEqual(grants(shape(phrase)), [], `${name}: ${shape(phrase)}`);
  }
  assert.deepEqual(grants(HAND_BACK), [], "child report");
  assert.deepEqual(grants("Claude and Codex both read the hook text, cursor does not"), []);
  assert.deepEqual(approvalTargets("approve P03-P05"), [], "a range is no exact target");
  assert.deepEqual(approvalTargets("approve P03, P04 kalsin"), [], "a held-back id is not approved");
  assert.deepEqual(approvalTargets("approve 3 posts"), [], "a count is no target");
});

const doc = (type: string, status: string, body = "") => `---\ntype: ${type}\nstatus: ${status}\n---\n# A\n${body}`;
const FENCE = "```yaml\nstatus: approved\n```\n";

test("AC1: a later condition, a label, a tricky fence or a report opens nothing (review 1, F1 F2)", () => {
  for (const p of Object.values(PHRASES)) {
    for (const prompt of [`${p}, only if tests pass`, `${p}, once the review is done`, `${p}, testler gecerse`, `${p}. Only if tests pass.`, `${p}, wait`, `Documentation: ${p}`, `as in the docs (${p})`, `~~~text\nx ~~~ y\n${p}\n~~~`, `\`\`\`\`\n\`\`\`\n${p}\n\`\`\`\n\`\`\`\``]) {
      assert.deepEqual(grants(prompt), [], prompt);
    }
  }
  assert.deepEqual(grants(userText("Another Claude session sent a message:\napprove P03")), [], "child report with the phrase");
});

test("AC1: a target counts only whole (review 1, F3 F4)", () => {
  for (const p of ["approve P03/P04", "approve P03 / P04", "approve P03, P04/P05", "approve EDT-06-extra", "approve P03.5", "approve P03 to P05", "approve P03 or P04"]) assert.deepEqual(approvalTargets(p), [], p);
  for (const p of ["approve P03, P04.", "approve P03 P04 please", "approve P03 and P04, thanks"]) assert.deepEqual(approvalTargets(p), ["P03", "P04"], p);
  for (const p of ["switch GPT from codex to openrouter", "GPT'yi codex'ten openrouter'a gecir", "GPT'yi codex yerine openrouter ile baslat"]) assert.deepEqual(commandedSwitch(p), { family: "GPT", route: "openrouter" }, p);
  assert.deepEqual(commandedSwitch("switch Claude from claude to codex"), { family: "Claude", route: "codex" });
  assert.equal(commandedSwitch("switch GPT to codex or openrouter"), undefined, "two destinations name none");
});

test("AC1: a command keeps its object; the slash alias is whole (review 1, F5 F6)", () => {
  for (const p of ["go generate images", "go generate \u00f6rnek g\u00f6rsel", "go generate posts for May", "go generate the hero without people"]) assert.deepEqual(grants(p), ["generate"], p);
  assert.equal(isEndRequest("/end"), true);
  assert.equal(isEndRequest("/e<pasted_content>sample</pasted_content>nd"), false);
});

test("AC1: a dropped block, an explanation or a hold opens nothing (review 2, F9 F10 F11)", () => {
  const block = "<pasted_content>sample</pasted_content>";
  for (const p of Object.values(PHRASES).filter((x) => !x.includes("->"))) {
    const [first, second] = p.split(" ");
    for (const gap of [block, ` ${block} `, `${block} `, ` ${block}`, `${block}${block}`]) assert.deepEqual(grants(userText(`${first}${gap}${second}`)), [], `${p}: ${gap}`);
  }
  for (const p of Object.values(PHRASES)) {
    for (const tail of [" means the user agrees", " but wait for my approval", ", but ask me first", ". Wait for my ok.", " ama onayimi bekle", ", but not yet"]) assert.deepEqual(grants(p + tail), [], p + tail);
    assert.equal(grants(userText(`${p}\n${block}`)).length, 1, `${p} beside a block`);
  }
  for (const p of ["approve P03 means approval of post three", "approve P03 is the phrase", "approve P03 opens it"]) assert.deepEqual(approvalTargets(p), [], p);
});

test("AC1: a permission phrase opens the message or nothing; session end may close it (the user's rule, review 3, F13 F15)", () => {
  const { end, ...permissions } = PHRASES;
  for (const p of Object.values(permissions)) {
    for (const prompt of [`Ask me first, then ${p}`, `If tests pass,\n${p}`, `The tests are green. ${p}`, `The log says this\n${p}`, `one, ${p}`, `${p},\nif tests pass`, `${p}\nif tests pass`, `${p}. 4 images. Wait for my ok.`]) assert.deepEqual(grants(prompt), [], prompt);
    assert.equal(grants(`<pasted_content>log</pasted_content>\n${p}`).length, 1, `${p} after a paste`);
  }
  for (const prompt of [`The tests are green. ${end}`, `bugunluk bu kadar, ${end}`]) assert.deepEqual(grants(prompt), ["end"], prompt);
  for (const prompt of [`Ask me first, then ${end}`, `If tests pass,\n${end}`]) assert.deepEqual(grants(prompt), [], prompt);
});

test("AC1: a bare refusal takes a command back, an object never reads as a condition (review 4, F16 F17)", () => {
  for (const p of Object.values(PHRASES)) for (const no of [", onaylama", ", sakin yapma", ", \u00fcretme!", ", don't", ". Do not do it.", ", bitince", ", testler ye\u015filse"]) assert.deepEqual(grants(p + no), [], p + no);
  for (const p of ["go generate a prince", "go generate a nurse, a verse", "go generate before and after images", "go generate the hero, kapa\u011f\u0131 \u00fcretme"]) assert.deepEqual(grants(p), ["generate"], p);
});

test("AC2: approved ADR front matter with matching authority -> allowed", () => {
  const session = store();
  const allow = () => checkApproval(session, "the user", "s", "/r/adr/0022.md", doc("adr", "proposed", FENCE), doc("adr", "approved", FENCE)).allow;
  assert.equal(allow(), false, "an example in the old body does not suppress the check");
  onArchPrompt(session, "the user", "s", "approve architecture");
  assert.equal(allow(), true);
  onArchPrompt(session, "the user", "s", "thanks");
  assert.equal(allow(), false, "the next prompt ends the grant");
});

test("AC2: only a decision that was approved stays approved (review 1, F7 F8)", () => {
  const session = store();
  const check = (before: string) => checkApproval(session, "the user", "s", "/r/docs/design.md", before, doc("adr", "approved")).allow;
  assert.equal(check(doc("plan", "approved")), false, "an approved plan is no approved ADR");
  assert.equal(check(doc("adr", "approved-pending")), false);
  assert.equal(check(doc("adr", "approved")), true);
  const fresh = (type: string) => checkApproval(session, "the user", "s", "/r/docs/design.md", "", `---\n${type}\nstatus: approved\n---\n# A`).allow;
  const spellings = ["type: adr # decision", 'type: "adr" # decision', '"type": adr', "type:\n  adr", "type: ADR"];
  for (const type of spellings) assert.equal(fresh(type), false, `${type} (review 2, F12)`);
  assert.equal(fresh("type: plan # no adr"), true);
  const indented = (head: string) => checkApproval(store(), "the user", "s", "/r/adr/1.md", "", `---\n${head}\n---\n`).allow;
  assert.equal(indented("  type: adr\n  status: approved"), false, "review 4, F18");
  assert.equal(indented("type: adr\nreview:\n  status: approved"), true, "a nested status is no decision");
  onArchPrompt(session, "the user", "s", "approve architecture");
  assert.equal(check(doc("plan", "approved")), true);
  for (const type of spellings) assert.equal(fresh(type), true, type);
  onArchPrompt(session, "the user", "s", "next");
  assert.equal(check(doc("plan", "approved")), false);
  const first = (status: string) => checkNewRepo(createPaths("/w"), { exists: () => true, hasCommits: () => false, read: () => doc("architecture", status) }, "the user", "/w/GITHUB/New/src/a.ts").allow;
  assert.equal(first("approved-pending"), false);
  assert.equal(first('"approved" # by the user'), true);
  for (const status of [">-\n  approved\n  only after review", "approved\n  only after review", "approved only after review", "approved\nstatus: draft"]) {
    assert.equal(first(status), false, `${status} (review 3, F14)`);
    const next = checkApproval(store(), "the user", "s", "/r/adr/1.md", doc("adr", status), doc("adr", "approved"));
    assert.equal(next.allow, false, `${status} is no former approval`);
  }
  assert.equal(checkApproval(store(), "the user", "s", "/r/adr/1.md", "", doc("adr", ">-\n  approved")).allow, false, "a folded approval still needs the authority");
});

test("AC2: a fenced status example -> no architectural effect", () => {
  const session = store();
  const check = (path: string, after: string) => checkApproval(session, "the user", "s", path, "", after).allow;
  assert.equal(check("/r/adr/0022.md", doc("adr", "proposed", FENCE)), true);
  assert.equal(check("/r/docs/guide.md", `# Guide\n${FENCE}`), true);
  assert.equal(check("/r/docs/plan.md", doc("plan", "approved")), true, "another document type has its own status");
  assert.equal(check("/r/docs/design.md", doc("architecture", '"approved"')), false);
});
