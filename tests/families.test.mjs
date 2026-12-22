import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTotals, familyKey, familyMember, groupFamilies, settleUp, withinFamilyBalances } from "../lib/calc.js";
import { familyNames, matchFamilies, resolveFamily } from "../components/families.js";

test("a trailing word 'family' is ignored when grouping", () => {
  const people = [
    { id: "a", name: "A", family: "Anshu family" }, { id: "b", name: "B", family: "anshu" },
    { id: "c", name: "C", family: " ANSHU   Family " }, { id: "d", name: "D", family: "Family" },
  ];
  assert.equal(familyKey(people[0]), familyKey(people[1]));
  assert.equal(familyKey(people[0]), familyKey(people[2]));
  assert.deepEqual(groupFamilies(people).map((g) => [g.name, g.size]), [["Anshu family", 3], ["Family", 1]]);
  assert.deepEqual(familyNames(people), ["Anshu family", "Family"]);
});

test("typing part of a family suggests it; typos are caught", () => {
  const names = ["Anshu family", "Sharma"];
  assert.deepEqual(matchFamilies("Anshu", names), { exact: "Anshu family", similar: [] });
  assert.deepEqual(matchFamilies("ansh", names).similar, ["Anshu family"]);
  assert.deepEqual(matchFamilies("Sharmaa", names).similar, ["Sharma"]);
  assert.deepEqual(matchFamilies("Iyer", names), { exact: null, similar: [] });
  assert.deepEqual(matchFamilies("", names).similar, names);
});

test("resolveFamily reuses existing families and needs confirmation for look-alikes", () => {
  const names = ["Anshu family", "Sharma"];
  assert.deepEqual(resolveFamily({ text: "  anshu ", createNew: false }, names), { family: "Anshu family" });
  assert.deepEqual(resolveFamily({ text: "", createNew: false }, names), { family: null });
  assert.deepEqual(resolveFamily({ text: "Iyer", createNew: false }, names), { family: "Iyer" });
  assert.match(resolveFamily({ text: "Sharmaa", createNew: false }, names).error, /Did you mean "Sharma family"/);
  assert.deepEqual(resolveFamily({ text: "Sharmaa", createNew: true }, names), { family: "Sharmaa" });
});

// Me and Shubho (one family) plus Ravi; amounts in rupees.
const ppl = [{ id: "me", name: "Me", family: "Ranjan" }, { id: "sh", name: "Shubho", family: "Ranjan" }, { id: "ravi", name: "Ravi" }];
const ex = (paidBy, amount, splitAmong, kind) => ({ paidBy, amount, splitAmong, shares: null, kind: kind ?? "expense" });

test("in-family balances: what members owe each other, only required once they've paid each other", () => {
  const expenses = [
    ex("me", 694, ["me"]),
    ex("sh", 20000, ["me"], "transfer"), // Shubho gave me 20000
    ex("sh", 6000, ["me"]), // Shubho paid my policy
  ];
  const su = settleUp(ppl, expenses);
  assert.deepEqual(su.families, []);
  assert.deepEqual(su.within, [{ family: "f:ranjan", from: "me", to: "sh", amt: 2600000 }]);
  assert.equal(su.settled, false);
  assert.ok(settleUp(ppl, [...expenses, ex("me", 26000, ["sh"], "settlement")]).settled);
  // Without a payment between them, an uneven family (e.g. a parent paying for kids) is optional.
  const kids = settleUp(ppl, [ex("me", 300, ["me", "sh", "ravi"])]);
  assert.deepEqual(kids.within, []);
  assert.deepEqual(kids.optional, [{ family: "f:ranjan", from: "sh", to: "me", amt: 10000 }]);
  assert.deepEqual(kids.families, [{ from: "p:ravi", to: "f:ranjan", amt: 10000 }]);
});

test("in-family balances take the family's dues with others out first, in proportion", () => {
  const people = [...ppl, { id: "x", name: "X", family: "Ranjan" }];
  // Me +200, X +100, Shubho -100, Ravi -200: Ranjan family is owed 200 by Ravi.
  const t = computeTotals(people, [ex("me", 300, ["sh", "ravi", "me"]), ex("x", 100, ["ravi"])]);
  const b = withinFamilyBalances(people, t);
  // 200 from Ravi is shared 2:1 between Me and X (133.34 / 66.66); what's left is Shubho's 100.
  assert.deepEqual([b.me, b.x, b.sh], [6666, 3334, -10000]);
  assert.equal(b.ravi, undefined);
  assert.equal(b.me + b.x + b.sh, 0);
  assert.equal(familyMember(people, t, "f:ranjan", false), "me");
  assert.equal(familyMember(people, t, "f:ranjan", true), "sh");
  // A family owing others: its debtors pay it; uneven paise go to the first ones.
  const t2 = computeTotals(people, [ex("ravi", 1, ["me", "sh", "x"])]);
  const b2 = withinFamilyBalances(people, t2);
  assert.deepEqual([b2.me, b2.sh, b2.x], [0, 0, 0]);
});
