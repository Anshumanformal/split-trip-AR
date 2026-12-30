import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCombinedReport, buildTripReport, spendingSeries } from "../lib/report.js";
import { createReportPdf, pdfMoney, pdfText, reportFileName, shortMoney } from "../lib/reportPdf.js";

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
  assert.equal(r.trips[0].expenses[0].split, "Amounts");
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
  assert.equal(pdfMoney(12345678, { currency: "USD" }), "USD 123,456.78");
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

const spend = (date, amount) => ({ date, amount });
const sum = (series) => Math.round(series.reduce((s, b) => s + b.value, 0) * 100) / 100;

test("spending series keeps every expense by widening the bucket size", () => {
  const exps = [spend("2026-03-01", 500), spend("2026-03-05", 300), spend("2026-03-20", 100)];
  const s = spendingSeries(exps, 10);
  assert.ok(s.length <= 10);
  assert.equal(s[0].unit, "week");
  assert.equal(sum(s), 900);
  assert.deepEqual(s.map((b) => b.key), ["2026-02-23", "2026-03-02", "2026-03-09", "2026-03-16"]);
  assert.deepEqual(s.map((b) => b.value), [500, 300, 0, 100]);
  assert.equal(s[1].label, "02/03");
  assert.equal(s[1].title, "Week of 02/03/2026");
});

test("spending series picks day, month or year granularity as needed", () => {
  const days = spendingSeries([spend("2026-03-01", 1.1), spend("2026-03-01", 2.2), spend("2026-03-03", 4)], 10);
  assert.equal(days[0].unit, "day");
  assert.deepEqual(days.map((b) => [b.label, b.value]), [["01/03", 3.3], ["02/03", 0], ["03/03", 4]]);

  const months = spendingSeries([spend("2025-11-15", 10), spend("2026-06-02", 20)], 10);
  assert.equal(months[0].unit, "month");
  assert.equal(months.length, 8);
  assert.deepEqual([months[0].label, months[0].title, months.at(-1).label], ["Nov 25", "November 2025", "Jun 26"]);
  assert.equal(sum(months), 30);

  const years = spendingSeries([spend("2020-01-01", 1), spend("2023-12-31", 2), spend("2021-07-04", 3)], 10);
  assert.equal(years[0].unit, "year");
  assert.deepEqual(years.map((b) => [b.label, b.value]), [["2020", 1], ["2021", 3], ["2022", 0], ["2023", 2]]);
  assert.deepEqual(spendingSeries([], 10), []);
});

test("PDF axis labels stay distinct for small step sizes", () => {
  assert.deepEqual([0, 50, 100, 150, 200].map(shortMoney), ["0", "0.5", "1", "1.5", "2"]);
  assert.deepEqual([0, 1, 2].map(shortMoney), ["0", "0.01", "0.02"]);
  assert.deepEqual([50000, 100000, 150000].map(shortMoney), ["500", "1k", "1.5k"]);
  assert.equal(shortMoney(25000000), "2.5L");
});

test("PDF renders very long and non-Latin names without crashing", async () => {
  const long = { ...goa, name: "W".repeat(60), people: [{ id: "a", name: "अनुश्री 日本" }, { id: "b", name: "M".repeat(40) }] };
  const doc = await createReportPdf(buildTripReport(long), { owner: "Ångström 😀" });
  assert.equal(new TextDecoder().decode(doc.output("arraybuffer").slice(0, 5)), "%PDF-");
});

// Sharma family (2) + Iyer family (3): Rs 1000 paid by a Sharma, split among all 5.
const families = {
  id: "t4", name: "Kerala", isLocked: false,
  people: [
    { id: "s1", name: "Asha", family: "Sharma" }, { id: "s2", name: "Ravi", family: "Sharma" },
    { id: "i1", name: "Kiran", family: "Iyer" }, { id: "i2", name: "Meena", family: " iyer " }, { id: "i3", name: "Tara", family: "Iyer" },
  ],
  expenses: [ex(1, 1000, "s1", ["s1", "s2", "i1", "i2", "i3"], "2026-04-01", "Houseboat")],
};

test("trip report balances and settles by family, counting every person as one head", () => {
  const r = buildTripReport(families);
  const t = r.trips[0];
  assert.deepEqual(t.balances.map(({ name, size, isFamily, paid, share, net }) => ({ name, size, isFamily, paid, share, net })), [
    { name: "Sharma", size: 2, isFamily: true, paid: 100000, share: 40000, net: 60000 },
    { name: "Iyer", size: 3, isFamily: true, paid: 0, share: 60000, net: -60000 },
  ]);
  assert.deepEqual(t.balances[1].members, ["Kiran", "Meena", "Tara"]);
  assert.deepEqual(t.settlements, [{ from: "Iyer", to: "Sharma", amt: 60000 }]);
  assert.equal(t.totalC, 100000);
  assert.equal(t.perHeadC, 20000);
  assert.equal(t.peopleCount, 5);
  assert.equal(t.familyCount, 2);
  assert.equal(t.expenses[0].paidBy, "Asha (Sharma)");
  assert.match(r.insights[0], /shared by 5 people in 2 families/);
  assert.ok(r.insights.some((i) => /^Sharma \(family of 2\) paid the most/.test(i)));
});

test("people without a family are a family of 1 shown by their own name; paybacks show family to family", () => {
  const trip = {
    ...families,
    people: [...families.people, { id: "x", name: "Solo", family: null }],
    expenses: [
      ex(1, 1200, "s1", ["s1", "s2", "i1", "i2", "i3", "x"], "2026-04-01", "Boat"),
      { ...ex(2, 100, "i2", ["s2"], "2026-04-02", "Settlement payment"), kind: "settlement" },
    ],
  };
  const t = buildTripReport(trip).trips[0];
  const solo = t.balances.find((b) => b.name === "Solo");
  assert.deepEqual([solo.size, solo.isFamily, solo.net], [1, false, -20000]);
  assert.equal(t.balances.find((b) => b.name === "Iyer").net, -50000);
  assert.deepEqual(t.paybacks, [{ from: "Iyer", to: "Sharma", amt: 10000, date: "2026-04-02" }]);
  assert.deepEqual(t.settlements, [{ from: "Iyer", to: "Sharma", amt: 50000 }, { from: "Solo", to: "Sharma", amt: 20000 }]);
});

test("combined report aggregates families across trips by name", () => {
  const again = { ...families, id: "t5", name: "Ooty", people: families.people.map((p) => ({ ...p, id: p.id + "b", family: p.family.toUpperCase() })), expenses: [ex(2, 500, "i1b", ["s1b", "i1b"], "2026-05-01", "Tea")] };
  const r = buildCombinedReport([families, again]);
  assert.equal(r.families, r.people);
  assert.equal(r.families.length, 2);
  const iyer = r.families.find((f) => f.name.toLowerCase() === "iyer");
  assert.deepEqual([iyer.trips, iyer.size, iyer.isFamily, iyer.paid, iyer.share, iyer.net], [2, 3, true, 50000, 85000, -35000]);
  assert.equal(r.families.reduce((s, f) => s + f.net, 0), 0);
  assert.equal(r.summary.people, 5);
  assert.equal(r.summary.families, 2);
  assert.ok(r.insights.some((i) => /shared by 5 people in 2 families/.test(i)));
});

test("PDFs render with families, including long family names", async () => {
  const long = { ...families, people: families.people.map((p, i) => ({ ...p, family: i < 2 ? "F".repeat(40) : "Iyer Venkataraman Extended Chennai Group" })) };
  for (const r of [buildTripReport(families), buildTripReport(long), buildCombinedReport([families, long, goa])]) {
    const doc = await createReportPdf(r);
    assert.equal(new TextDecoder().decode(doc.output("arraybuffer").slice(0, 5)), "%PDF-");
  }
});

test("reports break spending down by category, ignoring payments", () => {
  const cat = (e, category) => ({ ...e, category });
  const trip = {
    id: "t9", name: "Coorg", isLocked: false,
    people: [{ id: "a", name: "Asha" }, { id: "b", name: "Ravi" }],
    expenses: [
      cat(ex(1, 300, "a", ["a", "b"], "2026-03-01", "Homestay"), "stay"),
      cat(ex(2, 100, "b", ["a", "b"], "2026-03-02", "Lunch"), "food"),
      cat(ex(3, 50, "b", ["a", "b"], "2026-03-02", "Chai"), "food"),
      ex(4, 50, "a", ["a", "b"], "2026-03-03", "Misc"),
      { ...ex(5, 75, "b", ["a"], "2026-03-04", "Payback"), kind: "settlement" },
    ],
  };
  const r = buildTripReport(trip);
  const t = r.trips[0];
  assert.equal(t.hasCategories, true);
  assert.deepEqual(t.categories.map((c) => [c.label, c.amountC, c.count, c.pct]),
    [["Stay", 30000, 1, 60], ["Food & drinks", 15000, 2, 30], ["Uncategorised", 5000, 1, 10]]);
  assert.deepEqual(t.expenses.map((e) => e.category), ["Stay", "Food & drinks", "Food & drinks", "Uncategorised"]);
  assert.deepEqual(r.categories, t.categories);
  assert.ok(r.insights.some((i) => /Stay was the biggest category, 60% of spending \(1 expense\)/.test(i)));

  const combined = buildCombinedReport([trip, goa]);
  assert.equal(combined.hasCategories, true);
  assert.deepEqual(combined.categories.map((c) => [c.key, c.amountC]), [[null, 45050], ["stay", 30000], ["food", 15000]]);

  const old = buildTripReport(goa);
  assert.equal(old.hasCategories, false);
  assert.ok(old.insights.every((i) => !/category/.test(i)));
});

test("PDFs render with and without categories", async () => {
  const withCats = { ...goa, expenses: goa.expenses.map((e, i) => ({ ...e, category: i ? "transport" : "stay" })) };
  for (const r of [buildTripReport(withCats), buildCombinedReport([withCats, manali, empty])]) {
    const doc = await createReportPdf(r);
    assert.equal(new TextDecoder().decode(doc.output("arraybuffer").slice(0, 5)), "%PDF-");
  }
});

test("reports cover one currency: mixed currencies are rejected", async () => {
  assert.equal(buildTripReport({ ...goa, currency: "USD" }).currency, "USD");
  assert.equal(buildTripReport(goa).currency, "INR");
  assert.throws(() => buildCombinedReport([goa, { ...goa, id: "t9", currency: "EUR" }]), /different currencies \(INR, EUR\)/);
  const doc = await createReportPdf(buildTripReport({ ...goa, currency: "USD" }));
  assert.ok(doc.output().length > 1000);
});

test("money given changes balances but isn't spending; it's listed separately from paybacks", async () => {
  const lend = { ...ex(9, 50, "b", ["a"], "2026-03-02", "Cash for fuel"), kind: "transfer" };
  const r = buildTripReport({ ...goa, expenses: [...goa.expenses, lend] });
  const t = r.trips[0];
  assert.equal(t.totalC, 40050);
  assert.equal(t.expenseCount, 2);
  assert.equal(t.paidBackC, 0);
  assert.deepEqual(t.paybacks, []);
  assert.deepEqual(t.transfers, [{ from: "Ravi", to: "Asha", amt: 5000, date: "2026-03-02", description: "Cash for fuel" }]);
  // Ravi owed 99.75 and gave Asha 50, so now owes 49.75.
  assert.deepEqual(t.settlements, [{ from: "Ravi", to: "Asha", amt: 4975 }]);
  const doc = await createReportPdf(r);
  assert.equal(new TextDecoder().decode(doc.output("arraybuffer").slice(0, 5)), "%PDF-");
});
