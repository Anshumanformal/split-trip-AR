import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTripCsv, csvCell, csvFileName } from "../lib/csv.js";

const A = "a", B = "b", C = "c";
const trip = {
  trip: { name: "Goa", currency: "INR" },
  people: [{ id: A, name: "Asha" }, { id: B, name: "Bala, Jr" }, { id: C, name: "Chirag" }],
  expenses: [
    { description: "Hotel", amount: 100, paidBy: A, date: "2026-12-02", splitAmong: [A, B, C], shares: null, splitMode: "equal", category: "stay", createdAt: 2 },
    { description: "=SUM(A1)", amount: 83.5, paidBy: B, date: "2026-12-01", splitAmong: [A, B], shares: { [A]: 58.45, [B]: 25.05 }, splitMode: "exact",
      originalAmount: 1, originalCurrency: "USD", conversionRate: 83.5, notes: 'Said "hi"\nbye', createdAt: 1 },
    { description: "Payment", amount: 10, paidBy: C, date: "2026-12-03", splitAmong: [A], shares: null, kind: "settlement", createdAt: 3 },
  ],
};

test("CSV: one row per expense, balance change per person, totals that match balances", () => {
  const csv = buildTripCsv(trip);
  assert.ok(csv.startsWith("\uFEFF"));
  const lines = csv.slice(1).trimEnd().split("\r\n");
  assert.equal(lines[0], 'Date,Description,Category,Type,Paid by,Amount (INR),Original amount,Original currency,Exchange rate,Split,Notes,Asha,"Bala, Jr",Chirag');
  // Sorted by date; formula-like text is defused; quotes and newlines are escaped.
  assert.equal(lines[1], `2026-12-01,'=SUM(A1),,Expense,"Bala, Jr",83.5,1,USD,83.5,Amounts,"Said ""hi""\nbye",-58.45,58.45,0`);
  assert.equal(lines[2], "2026-12-02,Hotel,Stay,Expense,Asha,100,,,,Equal,,66.66,-33.33,-33.33");
  assert.equal(lines[3], "2026-12-03,Payment to Asha,,Payment,Chirag,10,,,,,,-10,0,10");
  assert.equal(lines[4], ",Total balance,,,,,,,,,,-1.79,25.12,-23.33");
});

test("CSV cells and file name", () => {
  assert.deepEqual([csvCell(null), csvCell(-5), csvCell("-5"), csvCell("@x"), csvCell("a,b")], ["", "-5", "'-5", "'@x", '"a,b"']);
  assert.equal(csvFileName("Goa 2026!", new Date(2026, 5, 1)), "splittripar-goa-2026-2026-06-01.csv");
});

test("money given is its own row type with no category or split", () => {
  const csv = buildTripCsv({
    trip: { name: "T", currency: "INR" },
    people: [{ id: "a", name: "Asha" }, { id: "b", name: "Ravi" }],
    expenses: [{ id: "1", kind: "transfer", description: "Loan", amount: 20, paidBy: "a", splitAmong: ["b"], shares: null, date: "2026-01-02", category: "food" }],
  });
  const row = csv.split("\r\n")[1].split(",");
  assert.deepEqual(row.slice(0, 6), ["2026-01-02", "Loan (to Ravi)", "", "Money given", "Asha", "20"]);
  assert.deepEqual(row.slice(-2), ["20", "-20"]);
});
