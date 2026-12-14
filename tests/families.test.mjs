import { test } from "node:test";
import assert from "node:assert/strict";
import { familyKey, groupFamilies } from "../lib/calc.js";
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
