import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTripExport, parseTripFile, tripFileName, TRIP_FILE_SCHEMA_VERSION } from "../lib/tripFile.js";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const C = "33333333-3333-3333-3333-333333333333";

function sampleTrip() {
  return {
    trip: { id: "trip-uuid", name: "Goa Trip", share_token: "secret-token", link_enabled: true },
    people: [{ id: A, name: "Anshuman" }, { id: B, name: "Bob" }, { id: C, name: "Chitra" }],
    expenses: [
      { id: "e2", description: "Taxi", amount: 100, paidBy: B, date: "2026-12-10", splitAmong: [A, B, C],
        shares: { [A]: 20, [B]: 30, [C]: 50 }, addedVia: "link", createdAt: Date.parse("2026-12-10T10:00:00Z") },
      { id: "e1", description: "Hotel", amount: 300, paidBy: A, date: "2026-12-09", splitAmong: [A, B],
        shares: null, addedVia: "owner", createdAt: Date.parse("2026-12-09T10:00:00Z") },
    ],
  };
}

const roundTrip = (obj) => parseTripFile(JSON.stringify(obj));

test("exports a trip with multiple expenses without DB ids or secrets", () => {
  const out = buildTripExport(sampleTrip(), new Date("2026-12-14T00:00:00Z"));
  assert.equal(out.format, "splittripar-trip");
  assert.equal(out.schemaVersion, TRIP_FILE_SCHEMA_VERSION);
  assert.equal(out.exportedAt, "2026-12-14T00:00:00.000Z");
  assert.deepEqual(out.trip, { name: "Goa Trip" });
  assert.deepEqual(out.people, [{ key: "p1", name: "Anshuman" }, { key: "p2", name: "Bob" }, { key: "p3", name: "Chitra" }]);
  assert.equal(out.expenses.length, 2);
  // ordered by creation, relationships mapped to person keys
  assert.deepEqual(out.expenses[0], {
    description: "Hotel", amount: 300, date: "2026-12-09", paidBy: "p1",
    split: { type: "equal", among: ["p1", "p2"] }, addedVia: "owner", createdAt: "2026-12-09T10:00:00.000Z",
  });
  assert.deepEqual(out.expenses[1].split, { type: "exact", shares: { p1: 20, p2: 30, p3: 50 } });
  const text = JSON.stringify(out);
  for (const secret of [A, B, C, "trip-uuid", "secret-token", "e1", "e2"]) assert.ok(!text.includes(`"${secret}"`), secret);
});

test("exports and re-imports a trip with no expenses", () => {
  const data = sampleTrip();
  data.expenses = [];
  const { preview } = roundTrip(buildTripExport(data));
  assert.deepEqual(preview.people, ["Anshuman", "Bob", "Chitra"]);
  assert.equal(preview.expenseCount, 0);
  assert.equal(preview.total, 0);
  assert.equal(preview.from, null);
});

test("parses a valid export and builds the preview", () => {
  const { data, preview } = roundTrip(buildTripExport(sampleTrip()));
  assert.equal(data.expenses.length, 2);
  assert.deepEqual(preview, {
    name: "Goa Trip", description: "", currency: "INR", people: ["Anshuman", "Bob", "Chitra"], expenseCount: 2, categorised: 0, total: 400,
    families: [
      { name: "Anshuman", people: ["Anshuman"], isFamily: false },
      { name: "Bob", people: ["Bob"], isFamily: false },
      { name: "Chitra", people: ["Chitra"], isFamily: false },
    ],
    from: "2026-12-09", to: "2026-12-10", exportedAt: data.exportedAt,
  });
});

test("trip description is optional, round-trips and is length-checked", () => {
  const f = buildTripExport({ ...sampleTrip(), trip: { ...sampleTrip().trip, description: "  Beach week \n with friends " } });
  assert.equal(f.trip.description, "Beach week \n with friends");
  assert.equal(roundTrip(f).preview.description, "Beach week \n with friends");
  assert.equal("description" in buildTripExport(sampleTrip()).trip, false);
  assert.throws(() => roundTrip({ ...f, trip: { ...f.trip, description: "x".repeat(501) } }), /description/);
  assert.throws(() => roundTrip({ ...f, trip: { ...f.trip, description: 5 } }), /description/);
});

test("expense notes are optional, trimmed on export and length-checked on import", () => {
  const t = sampleTrip();
  t.expenses[0] = { ...t.expenses[0], notes: "  Bill #42  " };
  const f = buildTripExport(t);
  assert.equal(f.expenses.find((e) => e.description === "Taxi").notes, "Bill #42");
  assert.equal(f.expenses.filter((e) => "notes" in e).length, 1);
  roundTrip(f);
  const bad = (notes) => ({ ...f, expenses: f.expenses.map((e) => ({ ...e, notes })) });
  assert.throws(() => roundTrip(bad("x".repeat(501))), /notes/);
  assert.throws(() => roundTrip(bad(["x"])), /notes/);
});

test("split mode and weights are exported and checked on import; older files without them still import", () => {
  const t = sampleTrip();
  t.expenses[0] = { ...t.expenses[0], splitMode: "percent", splitWeights: { [A]: 20, [B]: 30, [C]: 50 } };
  const f = buildTripExport(t);
  const taxi = f.expenses.find((e) => e.description === "Taxi");
  assert.equal(taxi.split.type, "exact");
  assert.equal(taxi.split.mode, "percent");
  assert.deepEqual(Object.values(taxi.split.weights), [20, 30, 50]);
  roundTrip(f);
  const withSplit = (split) => ({ ...f, expenses: f.expenses.map((e) => (e.description === "Taxi" ? { ...e, split: { ...e.split, ...split } } : e)) });
  assert.throws(() => roundTrip(withSplit({ weights: { p1: 20, p2: 30, p3: 40 } })), /add up to 100/);
  assert.throws(() => roundTrip(withSplit({ weights: { p1: 20, p2: 80 } })), /same people/);
  assert.throws(() => roundTrip(withSplit({ mode: "magic" })), /split mode/);
  assert.throws(() => roundTrip(withSplit({ mode: "shares", weights: undefined })), /missing split weights/);
  roundTrip(withSplit({ mode: "shares", weights: { p1: 2, p2: 3, p3: 5 } }));
  // Exact amounts with no mode (older files)
  const plain = buildTripExport(sampleTrip());
  assert.equal("mode" in plain.expenses.find((e) => e.description === "Taxi").split, false);
});

test("rejects invalid JSON and non-trip files", () => {
  assert.throws(() => parseTripFile("{not json"), /isn't valid JSON/);
  assert.throws(() => parseTripFile("[]"), /isn't a SplitTripAR trip file/);
  assert.throws(() => parseTripFile(JSON.stringify({ hello: 1 })), /isn't a SplitTripAR trip file/);
});

test("rejects unsupported schema versions", () => {
  const f = buildTripExport(sampleTrip());
  for (const v of [2, "1", 0, undefined]) {
    assert.throws(() => roundTrip({ ...f, schemaVersion: v }), /Unsupported trip file version/);
  }
});

test("rejects missing mandatory fields", () => {
  const f = buildTripExport(sampleTrip());
  assert.throws(() => roundTrip({ ...f, trip: {} }), /trip name/);
  assert.throws(() => roundTrip({ ...f, people: undefined }), /people or expenses/);
  assert.throws(() => roundTrip({ ...f, expenses: undefined }), /people or expenses/);
  const noDesc = structuredClone(f);
  delete noDesc.expenses[0].description;
  assert.throws(() => roundTrip(noDesc), /Expense #1: description/);
});

test("rejects invalid amounts and dates", () => {
  const f = buildTripExport(sampleTrip());
  const bad = (mut) => { const c = structuredClone(f); mut(c.expenses[0]); return c; };
  for (const amount of [0, -5, "300", 1.234, null]) {
    assert.throws(() => roundTrip(bad((e) => { e.amount = amount; })), /Expense #1: invalid amount/);
  }
  for (const date of ["2026-02-30", "09/12/2026", "1999-12-31", ""]) {
    assert.throws(() => roundTrip(bad((e) => { e.date = date; })), /Expense #1: invalid date/);
  }
  assert.throws(() => roundTrip(bad((e) => { e.split = { type: "exact", shares: { p1: 100, p2: 100 } }; })), /don't add up/);
});

test("amounts are checked exactly to the paisa, up to the DB limit", () => {
  const f = buildTripExport(sampleTrip());
  const withAmount = (amount) => {
    const c = structuredClone(f);
    Object.assign(c.expenses[0], { amount, split: { type: "equal", among: ["p1", "p2"] } });
    return c;
  };
  for (const amount of [1234567890.12, 9999999999.99, 0.01, 0.3]) {
    assert.doesNotThrow(() => roundTrip(withAmount(amount)), `accepts ${amount}`);
  }
  for (const amount of [0.1 + 0.2, 1e10, 12.345, NaN, Infinity]) {
    assert.throws(() => roundTrip(withAmount(amount)), /invalid amount/, `rejects ${amount}`);
  }
  const shares = structuredClone(f);
  shares.expenses[0].split = { type: "exact", shares: { p1: 0.1 + 0.2, p2: 299.7 } };
  assert.throws(() => roundTrip(shares), /invalid split amount/);
});

test("rejects equal splits that list a person twice", () => {
  const c = buildTripExport(sampleTrip());
  c.expenses[0].split = { type: "equal", among: ["p1", "p2", "p1"] };
  assert.throws(() => roundTrip(c), /Expense #1: the split lists the same person more than once/);
  const unknown = buildTripExport(sampleTrip());
  unknown.expenses[0].split = { type: "exact", shares: { p1: 100, ghost: 200 } };
  assert.throws(() => roundTrip(unknown), /isn't in the people list/);
});

test("rejects expenses referencing missing people and duplicate people", () => {
  const f = buildTripExport(sampleTrip());
  const c1 = structuredClone(f);
  c1.expenses[0].paidBy = "p9";
  assert.throws(() => roundTrip(c1), /payer isn't in the people list/);
  const c2 = structuredClone(f);
  c2.expenses[0].split.among = ["p1", "ghost"];
  assert.throws(() => roundTrip(c2), /isn't in the people list/);
  const c3 = structuredClone(f);
  c3.people[1].name = " anshuman ";
  assert.throws(() => roundTrip(c3), /duplicate name/);
});

test("rejects files over the size limits", () => {
  const f = buildTripExport(sampleTrip());
  const many = { ...f, expenses: Array.from({ length: 2001 }, () => f.expenses[0]) };
  assert.throws(() => roundTrip(many), /at most 2000 expenses/);
});

test("builds a safe file name", () => {
  assert.equal(tripFileName("Goa / Trip 2026!", new Date(2026, 11, 14, 12)), "splittripar-goa-trip-2026-2026-12-14.json");
  // Uses the local calendar date, not UTC (e.g. 00:30 or 23:30 local stays on that day).
  assert.equal(tripFileName("Goa", new Date(2026, 11, 14, 0, 30)), "splittripar-goa-2026-12-14.json");
  assert.equal(tripFileName("Goa", new Date(2026, 11, 14, 23, 30)), "splittripar-goa-2026-12-14.json");
});

test("payments round-trip with their kind and aren't counted in the preview total", () => {
  const t = sampleTrip();
  const before = parseTripFile(JSON.stringify(buildTripExport(t))).preview;
  t.expenses.push({ id: "pay", description: "Settlement payment", amount: 25, paidBy: B, date: "2026-12-11", splitAmong: [A], shares: null, addedVia: "owner", kind: "settlement", createdAt: Date.now() });
  const file = buildTripExport(t);
  assert.equal(file.expenses.at(-1).kind, "settlement");
  assert.equal(file.expenses.filter((e) => e.kind).length, 1);
  const { preview } = parseTripFile(JSON.stringify(file));
  assert.equal(preview.total, before.total);
  assert.equal(preview.expenseCount, before.expenseCount);
  file.expenses.at(-1).split.among = [file.expenses.at(-1).paidBy];
  assert.throws(() => parseTripFile(JSON.stringify(file)), /one person to one other/);
  file.expenses.at(-1).kind = "refund";
  assert.throws(() => parseTripFile(JSON.stringify(file)), /invalid "kind"/);
});

test("families round-trip, are omitted when unset and old files without them still import", () => {
  const t = sampleTrip();
  t.people[0].family = "Sharma";
  t.people[1].family = "  sharma ";
  t.people[2].family = null;
  const file = buildTripExport(t);
  assert.deepEqual(file.people, [
    { key: "p1", name: "Anshuman", family: "Sharma" },
    { key: "p2", name: "Bob", family: "sharma" },
    { key: "p3", name: "Chitra" },
  ]);
  const { data, preview } = roundTrip(file);
  // The family travels with the data that is sent to the import function.
  assert.deepEqual(data.people.map((p) => p.family), ["Sharma", "sharma", undefined]);
  assert.deepEqual(preview.families, [
    { name: "Sharma", people: ["Anshuman", "Bob"], isFamily: true },
    { name: "Chitra", people: ["Chitra"], isFamily: false },
  ]);

  const old = buildTripExport(sampleTrip());
  assert.ok(old.people.every((p) => !("family" in p)));
  assert.equal(roundTrip(old).preview.families.length, 3);
});

test("family is trimmed, blank means none, and invalid values are rejected", () => {
  const withFamily = (family) => { const f = buildTripExport(sampleTrip()); f.people[1].family = family; return f; };
  assert.equal(roundTrip(withFamily("  Iyer   family ")).data.people[1].family, "Iyer family");
  assert.ok(!("family" in roundTrip(withFamily("   ")).data.people[1]));
  assert.doesNotThrow(() => roundTrip(withFamily(null)));
  assert.doesNotThrow(() => roundTrip(withFamily("F".repeat(40))));
  assert.throws(() => roundTrip(withFamily("F".repeat(41))), /Person #2: family name must be at most 40/);
  for (const bad of [5, true, ["Sharma"], { name: "Sharma" }]) {
    assert.throws(() => roundTrip(withFamily(bad)), /Person #2: family must be text/);
  }
});

test("category is exported when set, round-trips, and old files without it still import", () => {
  const t = sampleTrip();
  t.expenses[0].category = "transport";
  t.expenses[1].category = null;
  t.expenses.push({ id: "e3", description: "Payback", amount: 50, paidBy: C, date: "2026-12-11", splitAmong: [A],
    shares: null, addedVia: "owner", kind: "settlement", category: null, createdAt: Date.parse("2026-12-11T10:00:00Z") });
  const file = buildTripExport(t);
  assert.ok(!("category" in file.expenses[0]));
  assert.equal(file.expenses[1].category, "transport");
  assert.ok(!("category" in file.expenses[2]));
  const { data, preview } = roundTrip(file);
  assert.deepEqual(data.expenses.map((e) => e.category), [undefined, "transport", undefined]);
  assert.equal(preview.categorised, 1);
  assert.equal(roundTrip(buildTripExport(sampleTrip())).preview.categorised, 0);
});

test("invalid categories and categorised payments are rejected", () => {
  const withCategory = (category, kind) => {
    const f = buildTripExport(sampleTrip());
    f.expenses[1].category = category;
    if (kind) { f.expenses[1].kind = kind; f.expenses[1].split = { type: "equal", among: ["p1"] }; }
    return f;
  };
  assert.doesNotThrow(() => roundTrip(withCategory(null)));
  assert.equal(roundTrip(withCategory(null)).preview.categorised, 0);
  for (const bad of ["Food", "", "drinks", 3, true, ["food"]]) {
    assert.throws(() => roundTrip(withCategory(bad)), /Expense #2: invalid category/, String(bad));
  }
  assert.throws(() => roundTrip(withCategory("food", "settlement")), /Expense #2: payments have no category/);
  assert.doesNotThrow(() => roundTrip(withCategory(null, "settlement")));
});

test("currency: trip currency and expenses paid in another currency round-trip and are checked", () => {
  const t = sampleTrip();
  t.trip = { ...t.trip, currency: "EUR" };
  t.expenses[1] = { ...t.expenses[1], originalAmount: 324.32, originalCurrency: "USD", conversionRate: 0.925 };
  const f = buildTripExport(t);
  assert.equal(f.trip.currency, "EUR");
  assert.deepEqual(f.expenses.find((e) => e.original).original, { amount: 324.32, currency: "USD", rate: 0.925 });
  assert.equal(roundTrip(f).preview.currency, "EUR");
  assert.equal("currency" in buildTripExport(sampleTrip()).trip, false);
  const withOrig = (o, i = f.expenses.findIndex((e) => e.original)) => ({ ...f, expenses: f.expenses.map((e, j) => (j === i ? { ...e, original: o } : e)) });
  assert.throws(() => roundTrip({ ...f, trip: { ...f.trip, currency: "euro" } }), /currency/);
  assert.throws(() => roundTrip(withOrig({ amount: 324.32, currency: "EUR", rate: 0.925 })), /trip's currency/);
  assert.throws(() => roundTrip(withOrig({ amount: 400, currency: "USD", rate: 0.925 })), /times the rate/);
  assert.throws(() => roundTrip(withOrig({ amount: 324.32, currency: "USD", rate: 0 })), /original amount/);
});
