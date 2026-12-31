/*
 * ---metadata---
 * type: app-source
 * @description: The one reader of the user's permission phrases (ADR 0022 decision 1): openingCommand / isCommanded accept a phrase only when the user's message opens with it; isRequested accepts "session end", which opens no permission, at the start of any clause. Quoted, fenced, pasted, listed, negated, conditional, reported and questioned phrases give nothing. approvalTargets reads the exact ids of "approve EDT-06", commandTargets those of "round", "accept" and "approve tests", which have to be the whole message. Works on folded text (lower case, no diacritics). When in doubt it reads no command: the user can repeat it plainly.
 * @layer: shared
 * @depends: kernel/prompt-text.ts
 * last-updated: 2026-12-21
 * last-model: claude-opus-5-6
 * last-change: approve tests (GAT-05c)
 */
import { userText } from "./prompt-text.ts";

export interface DirectCommand {
  /** The phrase as matched (folded text), with its groups. */
  match: RegExpExecArray;
  /** The folded text from the phrase to the end of its clause. */
  clause: string;
  /** The folded text after the phrase, to the end of its sentence. */
  tail: string;
}

/** Lower case without diacritics, plain apostrophes and quotes; the dotless i becomes i. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u0131/g, "i")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, '"');
}

/** Stands where quoted text was, so the words around it never join into a phrase. */
const GAP = " \u00a4 ";

/** Drops fenced blocks line by line: a fence closes only on a line of its own with the same character, at least as long; an open one runs to the end. */
function withoutFences(text: string): string {
  let open: string | undefined;
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    if (open !== undefined) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (close && close[0] === open[0] && close.length >= open.length) open = undefined;
      continue;
    }
    const at = /`{3,}|~{3,}/.exec(line);
    // A run that also ends on the same line is inline code, not a fence.
    if (at && !(at[0][0] === "`" && line.indexOf(at[0], at.index + at[0].length) >= 0)) {
      open = at[0];
      kept.push(line.slice(0, at.index) + GAP);
    } else kept.push(line);
  }
  return kept.join("\n");
}

/** Text that is shown, not said: fences, inline code, quotes, quote / table / heading / list / terminal lines. */
function withoutQuotes(text: string): string {
  return withoutFences(text)
    .replace(/(`+)[\s\S]*?(?:\1|$)/g, GAP)
    .replace(/"[^"]*(?:"|$)/g, GAP)
    .replace(/(?<![\w])'[^'\n]*'(?!\w)/g, GAP)
    .replace(/^[ \t]*(?:[>|#+*\u2022\u23fa\u23bf\u276f\u2502]|-\s|\d+[.)]\s).*$/gm, GAP);
}

/** Turkish negative verb forms; the infinitive (-mek, -mak) is not one. */
const NOT_VERB = String.raw`\b(?:yap|et|uret|ver|de|ac|baslat|calistir|kapat|onayla|bitir|gec|gecir|cevir|degistir|dokun|kullan|iste|yaz|sil)(?:me|ma|mi|mu)(?!k)\w*`;
/** Turkish "if" and "when" endings on the verbs and adjectives of a condition ("gecerse", "bitince"), so no other word counts. */
const IF_VERB = String.raw`\b(?!verse\b)(?:ol|gec|bit|bitir|gel|calis|onayla|iste|gerek|yap|et|ed|uret|de|diy|yaz|ver|kal|cik|basla|bak|gor|bul|kapan|tamamla|tamamlan|hazirla|hazirlan|dogrula|hazir|uygun|yesil|tamam|var|yok)(?:(?:[aeiu]?r|[iu]yor|m[ae]z|m[iu]s|[dt][iu]|[ae]cak|[ae]cek)?s[ae](?:[mkn]|n[iu]z)?|y?[iu]nc[ae])\b`;

const NEGATION = new RegExp(
  [
    String.raw`\b(?:not|never|cannot|dont|refuse|cancel|except|wait|waits|later|\w+n't)\b`,
    String.raw`\b(?:degil|hayir|sakin|asla|yok|iptal|henuz|kalsin|beklesin|bekle|haric)\b`,
    NOT_VERB
  ].join("|")
);
/** Before a command these refuse it; after it they only describe the object ("images with no text"). */
const REFUSAL = /\b(?:no|without)\b/;
const CONDITION = new RegExp(String.raw`\b(?:if|when|whenever|once|unless|until|after|before|eger|sonra|zaman)\b|${IF_VERB}`);
/** A clause that is nothing but a refusal ("..., onaylama", "..., don't do it"); one with its own object only limits the work. */
const CANCELLED = /^(?:(?:ama|but|actually|aslinda|no|hayir|please|lutfen|onu|bunu|sorry|pardon)[\s,]+)*(?:no|not|wait|stop|hold on|cancel|never ?mind|forget it|scratch that|hayir|yok|iptal|dur|bekle|vazgec(?:tim|tik|iyorum|iyoruz|elim)?|bosver)(?:\s+(?:yet|now|it|that|this|please|simdi|et|ediyorum|edelim|onu|bunu|lutfen))*[.!]*$/;
const TAKEN_BACK = new RegExp(String.raw`^(?:(?:ama|but|please|lutfen|hayir|sakin|onu|bunu|simdi)\s+)*(?:${NOT_VERB}(?:\s+(?:lutfen|simdi|henuz))*|(?:do not|don't|dont)(?:\s+(?:do|generate|approve|unlock|switch|it|that|this|yet|now|please))*)[.!]*$`);
/** A later clause that makes the command wait ("approve P03, only if the tests pass") or takes it back ("..., bekle"). */
const LATER = new RegExp(
  [
    String.raw`^(?:(?:but|and|only|just|ama|sadece|yalnizca|ancak|tabii)\s+)*(?:if|when|whenever|once|unless|until|after(?!\s+that\b)|before|provided|assuming|as long|eger)\b`,
    IF_VERB,
    String.raw`\b\w+[dt][iu][kg]\w*\s+(?:sonra|zaman)\b`,
    String.raw`^(?:no|not|wait|hold on|cancel|never mind|hayir|yok|iptal|dur|bekle|vazgectim)(?:\s+(?:yet|now|simdi))?[.!]*$`
  ].join("|")
);
/** A hold after the command in its sentence, or opening a later one: the user wants to be asked first. */
const HOLD = /\b(?:waits?|pause|hold (?:on|off|it)|not (?:yet|now)|ask me|my (?:ok|okay|go|approval)|bekle\w*|bana sor\w*|onayim\w*|(?:simdi|henuz) degil)\b/;
/** The phrase is reported, not given: before it, any sign of a text about it; after it, only a verb of saying. */
const REPORT = /\b(?:says?|said|writes?|wrote|types?|typed|phrase|example|means|e\.g|diye|diyor|dedi|yazar|yazdi\w*|yaziyor|ornek|ornegin|cumle\w*|ifade\w*)\b|:/;
const REPORT_AFTER = /\b(?:diye|diyor|dedi|yazar|yazdi\w*|yaziyor)\b/;
const QUESTION = /\?\s*$|\b(?:mi|mu|miyiz|muyuz|miyim|muyum|misin|musun|misiniz|how|why|what|nasil|neden|niye)\b/;
/** Words right after a phrase that make it a name, not a command. */
const NAMES_IT = /^(?:'\w+)?\s*(?:protocol|protok?ol\w*|hook\w*|rules?|kural\w*|phrase|command|komut\w*|ifade\w*|gate|is|was|are|does|opens|means|refers|allows|lets|grants|starts|triggers|should|would|will|can|must|has)\b/;

/** Words that may stand before a command. */
const LEAD = /^(?:(?:ok|okay|tamam|evet|yes|please|lutfen|hadi|haydi|peki|simdi|now|so|then|great|good|perfect|super|guzel|harika|olur|i)\b[\s!,.]*)+/;
/** A command may start a sentence or follow one of these; text after a colon, dash or bracket is a label's content. */
const CLAUSE_START = /[,;]|\s(?:and|ve)\s/;
const CLAUSE_END = /[,:;()\u2013\u2014]|\s-\s|\s(?:and|ve|but|ama)\s/;

/** Sentences of the direct text, lead words at its start dropped when given; a line ending in a colon or comma goes on in the next one. */
function sentences(prompt: string, lead?: RegExp): string[] {
  const direct = withoutQuotes(fold(userText(prompt))).trimStart();
  const text = (lead ? direct.replace(lead, "") : direct).replace(/([:,;])[ \t]*\n\s*/g, "$1 ");
  return text.split(/\n|(?<=[.!?])(?=\s)/).map((s) => s.trim()).filter(Boolean);
}

/** Start offsets of the clauses in a sentence. */
function clauseStarts(sentence: string): number[] {
  const starts = [0];
  for (const m of sentence.matchAll(new RegExp(CLAUSE_START.source, "g"))) starts.push(m.index + m[0].length);
  return starts;
}

/** A later sentence that takes the command back or makes it wait. */
const HELD = new RegExp(`^(?:(?:first|but|and|ama|once)\\s+)*${HOLD.source}`);
const LIMIT = /^(?:only|but|just|ama|sadece|yalnizca|ancak)\b/;

/** Clauses of the sentences after `at` that belong to the command: one opened by "only" or "but", or the next line when the command's line has no full stop. */
function continued(all: string[], at: number): string[] {
  const next = all[at + 1] ?? "";
  return LIMIT.test(next) || !/[.!]$/.test(all[at]) ? next.split(CLAUSE_END) : [];
}

/** The command `phrase` at the start of `text` (the rest of sentence `at`), unless its own words, a later clause or a later sentence drop it. */
function commandAt(all: string[], at: number, text: string, phrase: RegExp): DirectCommand | undefined {
  const match = new RegExp(`^(?:${phrase.source})`).exec(text);
  if (!match) return undefined;
  const tail = text.slice(match[0].length).replace(/\bbefore(?:\s+and\s+|\s*[/-]\s*)after\b/g, "comparison");
  const [rest, ...later] = tail.split(CLAUSE_END);
  const next = continued(all, at);
  const refused = NEGATION.test(rest) || CONDITION.test(rest) || REPORT_AFTER.test(rest) || NAMES_IT.test(tail) || QUESTION.test(text);
  const held = HOLD.test(tail) || (LIMIT.test(all[at + 1] ?? "") && next.some((c) => HOLD.test(c))) || all.slice(at + 1).some((s) => HELD.test(s) || TAKEN_BACK.test(s) || CANCELLED.test(s));
  if (refused || held || [...later, ...next].some((c) => [LATER, TAKEN_BACK, CANCELLED].some((re) => re.test(c.trim())))) return undefined;
  return { match, clause: match[0] + rest, tail };
}

/**
 * The permission `phrase` (matched on folded text) when the user's message opens with it, after at most a few lead words
 * ("ok, approve P03"). Anywhere else in a message it opens nothing: the text before it could always
 * change its meaning. What follows may still drop it: a negation, a condition, a hold, a question.
 */
export function openingCommand(prompt: string, phrase: RegExp): DirectCommand | undefined {
  const all = sentences(prompt, LEAD);
  return all.length ? commandAt(all, 0, all[0], phrase) : undefined;
}

/** True when the message opens with the permission phrase. */
export const isCommanded = (prompt: string, phrase: RegExp): boolean => openingCommand(prompt, phrase) !== undefined;

/**
 * True when `phrase` opens any clause of the message as a direct command. Only for a phrase that opens no permission
 * ("..., session end"): a negation, condition or report earlier in the sentence drops it.
 */
export function isRequested(prompt: string, phrase: RegExp): boolean {
  const all = sentences(prompt);
  return all.some((sentence, at) =>
    clauseStarts(sentence).some((start) => {
      const text = sentence.slice(start).trimStart().replace(LEAD, "");
      const before = sentence.slice(0, sentence.length - text.length);
      if ([NEGATION, REFUSAL, CONDITION, REPORT, HOLD].some((re) => re.test(before))) return false;
      return commandAt(all, at, text, phrase) !== undefined;
    })
  );
}

/** True when the whole prompt is the slash alias ("/end"). */
export const isSlashCommand = (prompt: string, name: string): boolean => userText(prompt).trim() === `/${name}`;

const TARGET = String.raw`(?:posts?\s*)?(?:[a-z]{2,}-\d+[a-z]?|p?\d+)\b`;
const TARGETS = String.raw`(${TARGET}(?:(?:\s*,\s*|\s+)(?:(?:and|ve)\s+)?${TARGET})*)`;

/**
 * What may follow a target list: nothing, a courtesy, or a new clause. Everything else (P03/P04, EDT-06-extra, a range, a
 * choice, a counted noun, an explanation) makes the approval unclear, and an unclear approval approves nothing.
 */
const TARGETS_END = /^(?:'[a-z]+)?(?:\s+(?:please|lutfen|thanks|thank you|now|simdi|too|tamam|ok|okay|onayliyorum))*\s*(?:$|[,;!]|\.(?=\s|$)|(?:and|ve|but|ama)\s)/;

/** After round, accept and approve tests only a courtesy may follow: they end a review or open what stays closed, and no list of words knows every way to take one back (GAT-03b review 2). */
const ALONE = /^(?:[\s.,!]|\b(?:please|lutfen|thanks|thank you|tesekkurler|sagol|now|simdi|tamam|ok|okay)\b)*$/;

/** The exact ids after `verb`, upper case and without "post": "approve EDT-06" -> EDT-06, "approve post 3, P04" -> 3, P04. */
export function commandTargets(prompt: string, verb: "approve" | "approve tests" | "round" | "accept"): string[] {
  const found = openingCommand(prompt, new RegExp(`${verb} ${TARGETS}`));
  if (!found || !TARGETS_END.test(found.tail)) return [];
  if (verb !== "approve" && !ALONE.test(sentences(prompt, LEAD).join(" ").slice(found.match[0].length))) return [];
  return [...new Set((found.match[1].match(/[a-z]{2,}-\d+[a-z]?|p?\d+/g) ?? []).map((id) => id.toUpperCase()))];
}

export const approvalTargets = (prompt: string): string[] => commandTargets(prompt, "approve");
