// Spreadsheet (CSV) export of a trip. Pure, so it can be unit-tested with `node --test`.
// One row per expense or payment, then one column per person with how the row changes their
// balance (+ they're owed, - they owe), and a final "Total balance" row.
import { prettyDate } from "./format.js";
import { computeTotals, isPayment } from "./calc.js";
import { categoryLabel, isCategory } from "./categories.js";

const SPLIT_LABEL = { equal: "Equal", shares: "Shares", percent: "Percent", exact: "Amounts" };

// Quotes when needed. Text starting with = + - @ (or a tab/CR) is prefixed with ' so spreadsheets
// don't run it as a formula; numbers are written as plain numbers.
export function csvCell(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const amt = (c) => Math.round(c) / 100;

export function buildTripCsv({ trip, people, expenses }) {
  const currency = trip.currency || "INR";
  const name = (id) => people.find((p) => p.id === id)?.name ?? "(removed)";
  const header = [
    "Date", "Description", "Category", "Type", "Paid by", `Amount (${currency})`,
    "Original amount", "Original currency", "Exchange rate", "Split", "Notes",
    ...people.map((p) => p.name),
  ];
  const rows = [header];
  const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt ?? 0) - (b.createdAt ?? 0));
  for (const e of sorted) {
    const t = computeTotals(people, [e]);
    const pay = isPayment(e);
    const given = e.kind === "transfer";
    rows.push([
      prettyDate(e.date),
      given ? `${e.description} (to ${name(e.splitAmong[0])})` : pay ? `Payment to ${name(e.splitAmong[0])}` : e.description,
      pay ? "" : isCategory(e.category) ? categoryLabel(e.category) : "",
      given ? "Money given" : pay ? "Payment" : "Expense",
      name(e.paidBy),
      e.amount,
      e.originalCurrency ? e.originalAmount : "",
      e.originalCurrency || "",
      e.originalCurrency ? e.conversionRate : "",
      pay ? "" : SPLIT_LABEL[e.splitMode] ?? (e.shares ? "Amounts" : "Equal"),
      e.notes || "",
      ...people.map((p) => amt(t[p.id].paid - t[p.id].share)),
    ]);
  }
  const all = computeTotals(people, expenses);
  rows.push(["", "Total balance", "", "", "", "", "", "", "", "", "", ...people.map((p) => amt(all[p.id].paid - all[p.id].share))]);
  // The BOM makes Excel read the file as UTF-8 (names, ₹, notes).
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function csvFileName(tripName, now = new Date()) {
  const slug = tripName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return `splittripar-${slug}-${local}.csv`;
}
