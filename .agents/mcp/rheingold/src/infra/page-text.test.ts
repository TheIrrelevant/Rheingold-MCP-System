/*
 * ---metadata---
 * type: test
 * @description: Cases of the HTML reader (GAT-04 AC2): what a reader sees counts, tags inside a word do not part it, block tags do, references are decoded once, and a hostile page costs no more than its length.
 * @depends: infra/page-text.ts, features/gates/logic/quote.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-04b)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteProblem } from "../features/gates/logic/quote.ts";
import { pageText } from "./page-text.ts";

const seen = (html: string) => pageText(html).replace(/\s+/g, " ").trim();

test("AC2: the text of a page is what its reader sees", () => {
  const cases: Array<[string, string]> = [
    ["<p>Keep <em>users</em> <a href='/x'>inf</a>ormed</p>", "Keep users informed"],
    ["<ul><li>One</li><li>Two</li></ul><td>a</td><td>b</td>", "One Two a b"],
    ["one<br>two<BR/>three", "one two three"],
    ["going on<sup>1</sup>, H<sub>2</sub>O", "going on 1 , H2O"],
    ["a<script>if (1 < 2) '</p>'</script >b<STYLE>p{}</style>c<noscript>x</noscript>d<template><p>y</p></template>e", "abcde"],
    ["a<!-- <p>x</p> -->b<!-->c<!DOCTYPE html>d<?xml x?>e</ >f", "abcdef"],
    ["a<b title='1 > 0' data-x = \"</b>\">b</b><i class=x>c</i>", "abc"],
    ["1 < 2 <3 a<", "1 < 2 <3 a<"],
    ["Fish &amp; Chips &lt;b&gt; &#8220;x&#x201D; &uuml;&Uuml;&yuml;&nbsp;y &#146;", "Fish & Chips <b> \u201cx\u201d \u00fc\u00dc\u00ff y \u2019"],
    ["&amp;lt; &unknown; &#0; &#xD800; &#x110000; &amp", "&lt; \u{1bc00} \ufffd \ufffd \ufffd &"],
    ["A &AMP; B&ampC &copy2026 &notit AT&T &foo &#8220x &#99999999999;", "A & B&C \u00a92026 \u00acit AT&T &foo \u201cx \ufffd"],
    ["a<template>x<template>y</template>z<!-- </template> --><script>'</template>'</script><b>w</b></template>b</template>c", "abc"],
    ["<title>Use <b> &amp; <i></title><textarea>Keep <b>users</b></textarea>x<xmp><b>y</b>&amp;</xmp>z", "Use <b> & <i> Keep <b>users</b> x <b>y</b>&amp; z"],
    ["a<plaintext><b>x</plaintext>", "a <b>x</plaintext>"],
    ["a<script>'</script\u00a0> b'</script\t>c", "ac"], ["a<script><!-- x --></script>b", "ab"], ["a<script><!--<script></script> b --></script>c", "a"],
    ["a<b =\"> x <i y=\"\">b", "a x b"], ["a<b x=y=\">b", "ab"], ["a<b x\u00a0=\u00a0\">b", "ab"], ["a<b x = \"1>\"y='>'/ >b", "ab"],
    ["a<!--x--!>b<!--!>c-->d<!---!>e-->f<!--->g", "abdfg"], ["<math>a<![CDATA[b]]></math>", "a\u{1bc00}"],
    ["in&shy;formed zero\u200bwidth", "informed zerowidth"],
    ["seen<script>never closed <p>x</p>", "seen"], ["seen<!-- never closed", "seen"], ["seen<a href=\"never closed>x", "seen"]
  ];
  for (const [html, text] of cases) assert.equal(seen(html), text, html);
});

test("AC2 negative: what the reader cannot tell carries no quote (review 2 F2, F10-F12)", () => {
  const rule = "Keep users informed about every change.";
  const found = (html: string, quote = rule) => quoteProblem(pageText(html), { type: "published", source: "x", quote }) === undefined;
  for (const html of [`<p>&alpha;${rule}</p>`, "Keep users &notin; informed about every change.", "Keep users <xmp>NEVER</xmp>informed about every change.", `<script>x = "</script\u00a0>${rule}"</script>`, `<template><template></template>${rule}</template>`]) assert.equal(found(html), false, html);
  assert.equal(found("Keep users &notin; informed about every change.", "Keep users \u00acin; informed about every change."), false);
  assert.equal(found(`<p>&check; ${rule}</p>`), true, "a sign it lacks beside the quote does no harm");
  assert.equal(found(`${`X${rule}\n`.repeat(3000)}${rule}`), true, "the place that counts may come after many cut words");
  assert.equal(found("Xabcd abcd abcd abcd abcd abcd", "abcd abcd abcd abcd abcd"), true, "overlapping places");
});

test("AC2 negative: a hostile page of 1 MB is read in one pass", { timeout: 60_000 }, () => {
  // Read in one pass each takes about 0.1 s; one that starts over at every sign takes far more than 5 s, also on a busy machine.
  for (const part of ["<!--", "<", "<a ", "<a =\"", "<a x= ", "</script", "<script>", "<script></script>", "&", "&#", "&amp", "&notit;", "&#x41", "<template>", "<title>", "<title></title>", "=", "<a" + " ".repeat(50)]) {
    const page = part.repeat(Math.floor(1_000_000 / part.length));
    const start = performance.now();
    pageText(page);
    assert.ok(performance.now() - start < 5000, JSON.stringify(part));
  }
  for (const page of ["x", " ", "/", "=", "a=", "\""].map((run) => `<a${run.repeat(1_000_000 / run.length)}`)) assert.equal(pageText(page), "");
  for (const [text, quote] of [["a", "a".repeat(40_000)], ["-ab", `${"-ab".repeat(13_000)}-a`]]) {
    const start = performance.now();
    assert.match(quoteProblem(text.repeat(1_000_000 / text.length), { type: "published", source: "x", quote }) ?? "", /word for word/);
    assert.ok(performance.now() - start < 5000, `a repeating page and quote: ${text}`);
  }
});
