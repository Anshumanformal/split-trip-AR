import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeSplitwise, parseCsv, splitwiseCategory, splitwiseToTrip, tripNameFromFile } from "../lib/splitwise.js";
import { parseTripFile } from "../lib/tripFile.js";
import { computeTotals } from "../lib/calc.js";

// Shaped like a real Splitwise "Export as spreadsheet" file (blank lines, total balance row).
const SAMPLE = [
  "\uFEFFDate,Description,Category,Cost,Currency,Asha,Bala,\"Chirag, Jr\"",
  "",
  "2024-01-05,\"Dinner at \"\"Thalassa\"\"\",Dining out,90.00,INR,60.00,-30.00,-30.00",
  "2024-01-05,Hotel,Hotel,100.00,INR,-33.33,66.67,-33.34",
  "2024-01-06,Taxi,Taxi,50.00,INR,-50.00,0.00,50.00",
  "2024-01-06,Fuel,Gas/fuel,120.00,INR,40.00,20.00,-60.00",
  "2024-01-07,Snacks for me,General,10.00,INR,0.00,0.00,0.00",
  "2024-01-08,Bala paid Asha,Payment,20.00,INR,-20.00,20.00,0.00",
  "",
  "2024-01-10,Total balance, , ,INR,-3.33,76.67,-73.34",
  "",
].join("\r\n");

const balances = (data) => {
  const people = data.people.map((p) => ({ id: p.key }));
  const ex = data.expenses.map((e) => ({
    amount: e.amount, paidBy: e.paidBy,
    splitAmong: e.split.type === "equal" ? e.split.among : Object.keys(e.split.shares),
    shares: e.split.type === "exact" ? e.split.shares : null,
  }));
  const t = computeTotals(people, ex);
  return data.people.map((p) => (t[p.key].paid - t[p.key].share) / 100);
};

test("splitwise: converts a group export into a valid trip whose balances match Splitwise", () => {
  assert.equal(looksLikeSplitwise(SAMPLE), true);
  const { data, warnings } = splitwiseToTrip(SAMPLE, "goa-trip_2024-01-10_export.csv");
  const { preview } = parseTripFile(JSON.stringify(data));
  assert.equal(preview.name, "Goa trip");
  assert.equal(preview.currency, "INR");
  assert.deepEqual(preview.people, ["Asha", "Bala", "Chirag, Jr"]);
  assert.deepEqual(balances(data), [-3.33, 76.67, -73.34]);

  const [dinner, hotel, taxi] = data.expenses;
  assert.deepEqual([dinner.description, dinner.amount, dinner.paidBy, dinner.category, dinner.split], ['Dinner at "Thalassa"', 90, "p1", "food", { type: "equal", among: ["p1", "p2", "p3"] }]);
  assert.deepEqual([hotel.amount, hotel.category, hotel.split], [100, "stay", { type: "exact", shares: { p2: 33.33, p1: 33.33, p3: 33.34 } }]);
  assert.deepEqual([taxi.amount, taxi.paidBy, taxi.split], [50, "p3", { type: "equal", among: ["p1"] }]);
  const fuel = data.expenses.filter((e) => e.description === "Fuel");
  assert.deepEqual(fuel.map((e) => [e.paidBy, e.amount, e.category]), [["p1", 40, "transport"], ["p2", 20, "transport"]]);
  assert.match(fuel[0].notes, /paid by several people/);
  const pay = data.expenses.find((e) => e.kind === "settlement");
  assert.deepEqual([pay.paidBy, pay.amount, pay.split, pay.category], ["p2", 20, { type: "equal", among: ["p1"] }, undefined]);
  assert.equal(data.expenses.some((e) => e.description === "Snacks for me"), false);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /1 expense .* was skipped/);
  assert.match(warnings[1], /1 expense was paid by several people/);
});

test("splitwise: currency, long descriptions, duplicate names and errors", () => {
  const long = "x".repeat(120);
  const { data } = splitwiseToTrip(`Date,Description,Category,Cost,Currency,Sam,Sam\n2024-02-01,${long},Movies,10.5,USD,10.50,-10.50\n`, "x.csv");
  assert.equal(data.trip.currency, "USD");
  assert.equal(data.trip.name, "X");
  assert.deepEqual(data.people.map((p) => p.name), ["Sam", "Sam (2)"]);
  assert.equal(data.expenses[0].description.length, 80);
  assert.equal(data.expenses[0].notes, long);
  assert.equal(data.expenses[0].category, "activities");
  parseTripFile(JSON.stringify(data));

  const head = "Date,Description,Category,Cost,Currency,A,B\n";
  assert.throws(() => splitwiseToTrip(`${head}2024-02-01,T,,10,USD,10,-10\n2024-02-01,T,,10,EUR,10,-10\n`), /several currencies \(USD, EUR\)/);
  assert.throws(() => splitwiseToTrip(`${head}2024-02-01,T,,10,USD,10,-9\n`), /Row 2: .*add up to zero/);
  assert.throws(() => splitwiseToTrip(`${head}01/02/2024,T,,10,USD,10,-10\n`), /YYYY-MM-DD/);
  assert.throws(() => splitwiseToTrip(`${head}2024-02-01,T,,ten,USD,10,-10\n`), /isn't a number/);
  assert.throws(() => splitwiseToTrip(`${head}2024-02-01,T,,0,USD,0,0\n`), /no expenses/);
  assert.throws(() => splitwiseToTrip("Date,Description,Category,Type,Paid by\n"), /SplitTripAR spreadsheet/);
  assert.throws(() => splitwiseToTrip("a,b\n1,2\n"), /isn't a Splitwise export/);
  assert.equal(looksLikeSplitwise('{"format":"splittripar-trip"}'), false);
});

test("splitwise: helpers", () => {
  assert.deepEqual(parseCsv('a,"b,""c"""\r\n\n1,2'), [["a", 'b,"c"'], [""], ["1", "2"]]);
  assert.equal(splitwiseCategory("Groceries"), "groceries");
  assert.equal(splitwiseCategory("General"), null);
  assert.equal(splitwiseCategory("Utilities - Other"), "other");
  assert.equal(tripNameFromFile("my_group_export.csv"), "My group");
  assert.equal(tripNameFromFile(".csv"), "Splitwise import");
});

test("a refund row imports and keeps Splitwise balances", () => {
  const t = splitwiseToTrip("Date,Description,Category,Cost,Currency,A,B\n2024-01-02,Refund,General,-100,INR,-50,50\n").data;
  parseTripFile(JSON.stringify(t));
  assert.equal(t.expenses.length, 1);
  const [e] = t.expenses;
  assert.equal(e.amount, 50);
  assert.equal(e.paidBy, t.people.find((p) => p.name === "B").key);
  assert.deepEqual(e.split, { type: "equal", among: [t.people.find((p) => p.name === "A").key] });
  assert.match(e.notes, /refund/);
});
