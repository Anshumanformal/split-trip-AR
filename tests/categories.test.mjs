import { test } from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_KEYS, NO_CATEGORY, categoryBreakdown, categoryLabel, matchesCategory, normCategory } from "../lib/categories.js";

test("keys match the database list and labels fall back to Uncategorised", () => {
  assert.deepEqual(CATEGORY_KEYS, ["food", "stay", "transport", "activities", "shopping", "groceries", "other"]);
  assert.equal(categoryLabel("transport"), "Transport & fuel");
  for (const v of [null, undefined, "", "Food", "nope"]) {
    assert.equal(categoryLabel(v), "Uncategorised");
    assert.equal(normCategory(v), null);
  }
});

test("breakdown sums in paise, counts, sorts by amount and skips payments", () => {
  const rows = categoryBreakdown([
    { amount: 0.1, category: "food" }, { amount: 0.2, category: "food" },
    { amount: 0.3, category: "stay" }, { amount: 0.3, category: null },
    { amount: 99, category: null, kind: "settlement" },
  ]);
  assert.deepEqual(rows.map((r) => [r.key, r.label, r.amountC, r.amount, r.count, r.pct]), [
    ["food", "Food & drinks", 30, 0.3, 2, 33.3],
    ["stay", "Stay", 30, 0.3, 1, 33.3],
    [null, "Uncategorised", 30, 0.3, 1, 33.3],
  ]);
  assert.deepEqual(categoryBreakdown([{ amount: 5, kind: "settlement" }]), []);
});

test("category filter matches one category, uncategorised spending, or everything", () => {
  const food = { category: "food" }, none = { category: null }, pay = { kind: "settlement", category: null };
  assert.ok([food, none, pay].every((e) => matchesCategory(e, "")));
  assert.deepEqual([food, none, pay].map((e) => matchesCategory(e, "food")), [true, false, false]);
  assert.deepEqual([food, none, pay].map((e) => matchesCategory(e, NO_CATEGORY)), [false, true, false]);
});
