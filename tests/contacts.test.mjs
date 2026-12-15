import { test } from "node:test";
import assert from "node:assert/strict";
import { filterGroups, nameKey, pickerGroups } from "../lib/contacts.js";

const contacts = [
  { id: "1", name: "ravi", family: "Kumar", upiId: "ravi@ybl" },
  { id: "2", name: "Asha", family: null, upiId: null },
  { id: "3", name: "Meena", family: "kumar family", upiId: null },
  { id: "4", name: "Bala", family: "Iyer", upiId: null },
  { id: "5", name: "Zed", family: "", upiId: null },
];

test("groups families A–Z (same family however it's spelled), then people without one", () => {
  const groups = pickerGroups(contacts, []);
  assert.deepEqual(groups.map((g) => [g.family, g.items.map((i) => i.contact.name)]), [
    ["Iyer", ["Bala"]],
    ["kumar family", ["Meena", "ravi"]],
    [null, ["Asha", "Zed"]],
  ]);
});

test("people already on the trip are marked, ignoring case and extra spaces", () => {
  const groups = pickerGroups(contacts, [{ id: "x", name: "  RAVI " }, { id: "y", name: "Someone else" }]);
  const flags = Object.fromEntries(groups.flatMap((g) => g.items).map((i) => [i.contact.name, i.inTrip]));
  assert.deepEqual(flags, { Bala: false, Meena: false, ravi: true, Asha: false, Zed: false });
  assert.equal(nameKey("  Asha   K "), "asha k");
});

test("search matches names, UPI IDs and whole families", () => {
  const groups = pickerGroups(contacts, []);
  const names = (q) => filterGroups(groups, q).flatMap((g) => g.items.map((i) => i.contact.name));
  assert.deepEqual(names("kumar"), ["Meena", "ravi"]);
  assert.deepEqual(names("YBL"), ["ravi"]);
  assert.deepEqual(names(" as "), ["Asha"]);
  assert.deepEqual(names(""), ["Bala", "Meena", "ravi", "Asha", "Zed"]);
  assert.deepEqual(names("nobody"), []);
});
