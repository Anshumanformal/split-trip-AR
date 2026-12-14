import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCombinedReport, buildTripReport } from "../lib/report.js";
import { createReportPdf, pdfMoney, pdfText, reportFileName } from "../lib/reportPdf.js";

const ex = (id, amount, paidBy, splitAmong, date, description = `e${id}`, shares = null) =>
  ({ id, description, amount, paidBy, splitAmong, shares, date });

const goa = {
  id: "t1", name: "Goa", isLocked: false,
  people: [{ id: "a", name: "Asha" }, { id: "b", name: "Ravi" }],
  expenses: [ex(1, 300, "a", ["a", "b"], "2026-03-01", "Hotel"), ex(2, 100.5, "b", ["a", "b"], "2026-03-03", "Taxi")],
};
const manali = {
  id: "t2", name: "Manali", isLocked: true,
  people: [{ id: "c", name: " asha " }, { id: "d", name: "Meena" }],
  expenses: [ex(3, 1000, "d", ["c", "d"], "2026-05-10", "Cab", { c: 400, d: 600 })],
};
const empty = { id: "t3", name: "Later", isLocked: false, people: [], expenses: [] };

test("combined totals, trip shares and settlements are exact", () => {
  const r = buildCombinedReport([goa, manali, empty], { generatedAt: new Date("2026-06-01") });
  assert.equal(r.kind, "combined");
  assert.equal(r.summary.totalC, 140050);
  assert.equal(r.summary.expenses, 3);
  assert.equal(r.summary.trips, 3);
  assert.equal(r.summary.lockedTrips, 1);
  assert.equal(r.summary.from, "2026-03-01");
  assert.equal(r.summary.to, "2026-05-10");
  assert.deepEqual(r.trips.map((t) => t.name), ["Manali", "Goa", "Later"]);
  assert.equal(r.trips[0].sharePct, 71.4);
  // Goa: Asha paid 300, share 200.25 -> Ravi owes 99.75
  const g = r.trips[1];
  assert.deepEqual(g.settlements, [{ from: "Ravi", to: "Asha", amt: 9975 }]);
  assert.equal(r.summary.outstandingC, 9975 + 40000);
  assert.equal(r.summary.settledTrips, 1); // the empty trip
  assert.equal(r.trips[0].expenses[0].split, "Exact");
});

test("people are combined across trips by name, case and spaces ignored", () => {
  const r = buildCombinedReport([goa, manali]);
  const asha = r.people.find((p) => p.name.toLowerCase() === "asha");
  assert.equal(asha.trips, 2);
  assert.equal(asha.paid, 30000);
  assert.equal(asha.share, 20025 + 40000);
  assert.equal(r.summary.people, 3);
  assert.equal(r.people.reduce((s, p) => s + p.net, 0), 0);
});

test("timeline is monthly for long spans with gaps filled, daily for short ones", () => {
  const long = buildCombinedReport([goa, manali]).timeline;
  assert.equal(long.unit, "month");
  assert.deepEqual(long.buckets.map((b) => [b.key, b.amountC]), [["2026-03", 40050], ["2026-04", 0], ["2026-05", 100000]]);
  const short = buildTripReport(goa).timeline;
  assert.equal(short.unit, "day");
  assert.deepEqual(short.buckets.map((b) => b.amountC), [30000, 0, 10050]);
});

test("top expenses are sorted and limited; empty input is safe", () => {
  assert.deepEqual(buildCombinedReport([goa, manali]).topExpenses.map((e) => e.description), ["Cab", "Hotel", "Taxi"]);
  const r = buildCombinedReport([]);
  assert.equal(r.summary.totalC, 0);
  assert.equal(r.summary.largest, null);
  assert.deepEqual(r.timeline.buckets, []);
});

test("trip report has trip-specific insights", () => {
  const r = buildTripReport(goa);
  assert.equal(r.kind, "trip");
  assert.match(r.insights[0], /2 expenses over 3 days, shared by 2 people/);
  assert.ok(r.insights.every((i) => !/across \d+ trip/.test(i)));
  assert.ok(r.insights.some((i) => /1 payment is needed/.test(i)));
});

test("PDF helpers format money and strip unsupported characters", () => {
  assert.equal(pdfMoney(12345678), "Rs 1,23,456.78");
  assert.equal(pdfMoney(-500, { sign: true }), "-Rs 5.00");
  assert.equal(pdfText("Café – “trip” ₹"), 'Cafe - "trip" ?');
  assert.equal(reportFileName(new Date(2026, 5, 1), "Goa 2026!"), "splittrip-goa-2026-report-2026-06-01.pdf");
  assert.equal(reportFileName(new Date(2026, 5, 1)), "splittrip-combined-report-2026-06-01.pdf");
});

test("PDFs render for combined and single-trip reports", async () => {
  for (const r of [buildCombinedReport([goa, manali, empty]), buildTripReport(goa), buildTripReport(empty)]) {
    const doc = await createReportPdf(r, { owner: "Asha" });
    const bytes = doc.output("arraybuffer");
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
    assert.ok(doc.getNumberOfPages() >= 1);
  }
});

test("recorded paybacks settle balances but aren't counted as spending", () => {
  const paid = { ...goa, expenses: [...goa.expenses, { ...ex(9, 99.75, "b", ["a"], "2026-03-04", "Settlement payment"), kind: "settlement" }] };
  const r = buildTripReport(paid);
  const t = r.trips[0];
  assert.equal(t.totalC, 40050);
  assert.equal(t.expenseCount, 2);
  assert.equal(t.paidBackC, 9975);
  assert.deepEqual(t.settlements, []);
  assert.ok(t.balances.every((b) => b.net === 0));
  assert.equal(t.balances.find((b) => b.name === "Ravi").paid, 10050);
  assert.ok(r.insights.some((i) => /fully settled/.test(i)));
  assert.ok(r.topExpenses.every((e) => e.description !== "Settlement payment"));
});
