/*
 * ---metadata---
 * type: test
 * @description: GAT-04 AC2, refusals through the whole report: a public URL whose page the engine cannot open or that lacks the quote verifies nothing and says why. The adapter alone: infra/public-page.test.ts.
 * @depends: features/gates/index.ts, testkit/gate-ux.test.ts, testkit/gate-tasks.test.ts, testkit/web-page.test.ts
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create (GAT-04b)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type * as gates from "./features/gates/index.ts";
import { record } from "./testkit/gate-tasks.test.ts";
import { DATA, PUBLISHED, RULE, uiTask, uxer } from "./testkit/gate-ux.test.ts";
import { html, redirect, site } from "./testkit/web-page.test.ts";

const from = (source: string, over: Partial<gates.UxClaim> = {}): gates.UxClaim => ({ ...PUBLISHED, ...over, evidence: { ...PUBLISHED.evidence!, source } });

test("AC2 negative: private destination, timeout or paraphrase -> unverified with reason", async (t) => {
  const web = await site(t, {
    "guide.example/other": html("<p>Users should be kept informed about what is going on.</p>"),
    "guide.example/slow": (res) => res.writeHead(200, { "Content-Type": "text/html" }).write(`<p>${RULE}</p>`),
    "guide.example/inward": redirect("https://intranet.example/guide"),
    "intranet.example/guide": html(RULE)
  }, { "intranet.example": ["10.0.0.7"] }, { ms: 300 });
  const task = uiTask();
  const before = task.read();
  const deps = { ...task.boot(), page: web.open };
  const cases: Array<[string, RegExp]> = [
    ["https://intranet.example/guide", /intranet\.example does not lead to a public address/],
    ["https://guide.example/inward", /intranet\.example does not lead to a public address/],
    ["https://127.0.0.1/guide", /does not lead to a public address/],
    ["https://guide.example/slow", /was not read within 0\.3 s/],
    ["https://guide.example/other", /not in the source word for word/],
    ["https://guide.example/none", /status 404/]
  ];
  for (const [source, why] of cases) {
    const out = await task.submit([from(source)], {}, uxer, deps);
    assert.match(out.ok ? "ok" : `${out.code} ${out.reason}`, /^bad-evidence EDT-06: UX2 \(MEDIUM\): /, source);
    assert.match(out.ok ? "ok" : out.reason, why, source);
  }
  assert.equal(task.read(), before, "a refusal stores nothing");
  assert.equal(web.got.some((r) => r.at.startsWith("intranet")), false, "the private host was never asked");
  // Labelled LOW the claim stands as an assumption, with the reason.
  record(await task.submit([DATA, from("https://intranet.example/guide", { confidence: "LOW" })], {}, uxer, deps));
  const { status, reason } = task.status().ux!.claims[1];
  assert.equal(status, "assumption");
  assert.match(reason ?? "", /public address/);
});

test("AC2: a page several claims quote is opened once in a report", async (t) => {
  const web = await site(t, { "guide.example/rules": html(`<p>${RULE}</p>`) });
  const task = uiTask();
  const source = "https://guide.example/rules";
  record(await task.submit([from(source), from(source, { id: "UX5" })], {}, uxer, { ...task.boot(), page: web.open }));
  assert.equal(web.got.length, 1);
});
