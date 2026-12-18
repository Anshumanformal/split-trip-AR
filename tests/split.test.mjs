import { test } from "node:test";
import assert from "node:assert/strict";
import { allocate, equalParts, splitModeOf, weightLabel } from "../lib/split.js";

const sum = (a) => a.reduce((s, x) => s + x, 0);

test("allocate: parts add up exactly and follow the weights", () => {
  assert.deepEqual(allocate(10000, [2, 1, 1]), [5000, 2500, 2500]);
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]); // leftover paise to the earliest tie
  assert.deepEqual(allocate(1000, [33.33, 33.33, 33.34]), [333, 333, 334]); // biggest remainder wins
  for (const [total, w] of [[99999, [3, 7, 11]], [1, [1, 1, 1]], [123457, [0.5, 1.5, 2.25, 10]], [5000, [60, 40]]]) {
    const parts = allocate(total, w);
    assert.equal(sum(parts), total);
    const W = sum(w);
    parts.forEach((c, i) => assert.ok(Math.abs(c - (total * w[i]) / W) < 1, `${c} vs ${(total * w[i]) / W}`));
  }
  assert.deepEqual(allocate(100, [0, 0]), [0, 0]);
});

test("equalParts matches the equal split used for balances", () => {
  assert.deepEqual(equalParts(100, 3), [34, 33, 33]);
  assert.deepEqual(equalParts(0, 2), [0, 0]);
  assert.deepEqual(equalParts(5, 0), []);
});

test("splitModeOf reads older rows (shares but no mode) as exact amounts", () => {
  assert.equal(splitModeOf(null), "equal");
  assert.equal(splitModeOf({ shares: null, splitMode: "shares" }), "equal");
  assert.equal(splitModeOf({ shares: { a: 1 } }), "exact");
  assert.equal(splitModeOf({ shares: { a: 1 }, splitMode: "equal" }), "exact");
  assert.equal(splitModeOf({ shares: { a: 1 }, splitMode: "percent" }), "percent");
});

test("weightLabel", () => {
  assert.equal(weightLabel("shares", 1), "1 share");
  assert.equal(weightLabel("shares", 2.5), "2.5 shares");
  assert.equal(weightLabel("percent", 33.33), "33.33%");
  assert.equal(weightLabel("exact", 5), null);
  assert.equal(weightLabel("shares", undefined), null);
});
