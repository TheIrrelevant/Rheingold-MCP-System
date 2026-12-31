/*
 * ---metadata---
 * type: test
 * @description: agy usage snapshot: recorded shape (hand-written), group ids from bucket ids, 5-hour before weekly, used percent, reset in ms or null, failure and wrong shapes, throttle.
 * @depends: features/touchbar/logic/agy-usage.ts
 * last-updated: 2026-12-10
 * last-model: claude-opus-5-5
 * last-change: create (agy host step 05)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AGY_USAGE_EVERY_MS, agyUsageDue, agyUsageSnapshot } from "./agy-usage.ts";

const output = JSON.stringify({
  status: "SUCCESS",
  response: "ignored text",
  command: {
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.93, reset_time: "2026-12-17T10:03:18Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.79, reset_time: "2026-12-10T15:03:18Z" }
          ]
        },
        { name: "Claude and GPT models", buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 1 }, { id: "3p-5h", window: "5h", remaining_fraction: 1 }] }
      ]
    }
  }
});

test("snapshot: groups by bucket id prefix, 5-hour first, percent used, reset in ms", () => {
  const s = agyUsageSnapshot(output, 42);
  assert.deepEqual(s, {
    v: 1,
    at: 42,
    groups: [
      { id: "gemini", name: "Gemini Models", windows: [
        { minutes: 300, usedPercent: 21, resetsAt: Date.parse("2026-12-10T15:03:18Z") },
        { minutes: 10080, usedPercent: 7, resetsAt: Date.parse("2026-12-17T10:03:18Z") }
      ] },
      { id: "3p", name: "Claude and GPT models", windows: [
        { minutes: 300, usedPercent: 0, resetsAt: null },
        { minutes: 10080, usedPercent: 0, resetsAt: null }
      ] }
    ]
  });
  assert.ok(!JSON.stringify(s).includes("ignored text"));
});

test("failures and wrong shapes give no snapshot", () => {
  assert.equal(agyUsageSnapshot("not json", 1), undefined);
  assert.equal(agyUsageSnapshot(JSON.stringify({ status: "ERROR" }), 1), undefined);
  assert.equal(agyUsageSnapshot(JSON.stringify({ status: "SUCCESS", command: { data: { groups: [] } } }), 1), undefined);
  assert.equal(agyUsageSnapshot(JSON.stringify({ status: "SUCCESS", command: { data: { groups: [{ name: "G", buckets: [{ id: "g-x", window: "daily", remaining_fraction: 1 }] }] } } }), 1), undefined);
});

test("throttle", () => {
  assert.equal(agyUsageDue(undefined, 5), true);
  assert.equal(agyUsageDue(1000, 1000 + AGY_USAGE_EVERY_MS - 1), false);
  assert.equal(agyUsageDue(1000, 1000 + AGY_USAGE_EVERY_MS), true);
});
