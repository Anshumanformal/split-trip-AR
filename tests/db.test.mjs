// Integration tests against a real Supabase database with supabase/schema.sql applied.
// Opt-in: SUPABASE_TEST_URL=... SUPABASE_TEST_KEY=<publishable key> npm test
// Uses throwaway sign-ups, so email confirmation must be off (the default for `supabase start`).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { buildTripExport } from "../lib/tripFile.js";

const URL = process.env.SUPABASE_TEST_URL;
const KEY = process.env.SUPABASE_TEST_KEY;
const skip = !URL || !KEY ? "set SUPABASE_TEST_URL and SUPABASE_TEST_KEY to run" : false;

const client = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const ok = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};
const toExpense = (r) => ({
  id: r.id, description: r.description, amount: Number(r.amount), paidBy: r.paid_by, date: r.expense_date,
  splitAmong: r.split_among, shares: r.shares, addedVia: r.added_via, createdAt: Date.parse(r.created_at),
});

let alice, bob, anon, aliceTrip, people, hotel, taxi;

async function signUp() {
  const c = client();
  const email = `test-${crypto.randomUUID()}@example.com`;
  const { data, error } = await c.auth.signUp({ email, password: "password123" });
  if (error) throw error;
  assert.ok(data.session, "sign-up must return a session (disable email confirmation)");
  return c;
}

async function loadTrip(c, tripId) {
  const trip = ok(await c.from("trips").select("id,name,owner_id").eq("id", tripId).single());
  const ppl = ok(await c.from("people").select("id,name").eq("trip_id", tripId).order("created_at"));
  const exp = ok(await c.from("expenses").select("*").eq("trip_id", tripId).order("created_at"));
  return { trip, people: ppl, expenses: exp.map(toExpense) };
}

before(async () => {
  if (skip) return;
  [alice, bob] = await Promise.all([signUp(), signUp()]);
  anon = client();
  aliceTrip = ok(await alice.from("trips").insert({ name: "Goa Trip" }).select("id").single()).id;
  people = ok(await alice.from("people").insert(["Anshuman", "Bob", "Chitra"].map((name) => ({ trip_id: aliceTrip, name }))).select("id,name"));
  const [a, b, c] = people.map((p) => p.id);
  hotel = ok(await alice.from("expenses").insert({
    trip_id: aliceTrip, description: "Hotel", amount: 300, paid_by: a, expense_date: "2026-12-09", split_among: [a, b],
  }).select("*").single());
  taxi = ok(await anon.rpc("trip_add_expense", {
    p_token: ok(await alice.from("trips").select("share_token").eq("id", aliceTrip).single()).share_token,
    p_description: "Taxi", p_amount: 100, p_paid_by: b, p_date: "2026-12-10", p_split_among: [a, b, c],
    p_shares: { [a]: 20, [b]: 30, [c]: 50 },
  }));
});

// ---------- Expense editing ----------

test("edit: updates a single field in place", { skip }, async () => {
  const rows = ok(await alice.from("expenses").update({ description: "Hotel (2 nights)" }).eq("id", hotel.id).select("*"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, hotel.id);
  assert.equal(rows[0].description, "Hotel (2 nights)");
  assert.equal(Number(rows[0].amount), 300);
  assert.deepEqual(rows[0].split_among, hotel.split_among);
});

test("edit: updates multiple fields, keeps id and added_via, creates no duplicate", { skip }, async () => {
  const [a, b, c] = people.map((p) => p.id);
  const before = ok(await alice.from("expenses").select("id").eq("trip_id", aliceTrip)).length;
  const rows = ok(await alice.from("expenses").update({
    amount: 120, paid_by: c, expense_date: "2026-12-11", split_among: [a, c], shares: { [a]: 70, [c]: 50 },
  }).eq("id", taxi.id).select("*"));
  assert.equal(rows[0].id, taxi.id);
  assert.equal(Number(rows[0].amount), 120);
  assert.equal(rows[0].paid_by, c);
  assert.equal(rows[0].expense_date, "2026-12-11");
  assert.deepEqual(rows[0].shares, { [a]: 70, [c]: 50 });
  assert.equal(rows[0].added_via, "link");
  assert.equal(ok(await alice.from("expenses").select("id").eq("trip_id", aliceTrip)).length, before);
});

test("edit: invalid changes are rejected and the row is unchanged", { skip }, async () => {
  const [a, b] = people.map((p) => p.id);
  const { error } = await alice.from("expenses").update({ amount: 999, shares: { [a]: 1, [b]: 1 }, split_among: [a, b] }).eq("id", taxi.id);
  assert.match(error.message, /must add up/);
  const { error: e2 } = await alice.from("expenses").update({ paid_by: crypto.randomUUID() }).eq("id", taxi.id);
  assert.ok(e2);
  const row = ok(await alice.from("expenses").select("amount").eq("id", taxi.id).single());
  assert.equal(Number(row.amount), 120);
});

test("edit: other users and anonymous users cannot modify expenses", { skip }, async () => {
  const rows = ok(await bob.from("expenses").update({ description: "hacked" }).eq("id", hotel.id).select("*"));
  assert.equal(rows.length, 0);
  const { error } = await anon.from("expenses").update({ description: "hacked" }).eq("id", hotel.id);
  assert.match(error.message, /permission denied/);
  const row = ok(await alice.from("expenses").select("description").eq("id", hotel.id).single());
  assert.equal(row.description, "Hotel (2 nights)");
});

// ---------- Export / import ----------

let exported, bobTripId;

test("import: another user imports an exported trip as a new trip they own", { skip }, async () => {
  const source = await loadTrip(alice, aliceTrip);
  exported = JSON.parse(JSON.stringify(buildTripExport(source)));
  // An attacker-controlled file must not be able to choose the owner.
  exported.trip.owner_id = source.trip.owner_id;
  exported.owner_id = source.trip.owner_id;

  bobTripId = ok(await bob.rpc("import_trip", { p_data: exported }));
  assert.notEqual(bobTripId, aliceTrip);

  const { data: me } = await bob.auth.getUser();
  const imported = await loadTrip(bob, bobTripId);
  assert.equal(imported.trip.owner_id, me.user.id);
  assert.equal(imported.trip.name, "Goa Trip");
  assert.deepEqual(imported.people.map((p) => p.name), ["Anshuman", "Bob", "Chitra"]);

  // New ids everywhere
  const oldIds = new Set([...source.people.map((p) => p.id), ...source.expenses.map((e) => e.id)]);
  for (const x of [...imported.people, ...imported.expenses]) assert.ok(!oldIds.has(x.id));

  // Same fields and relationships (compared by person name)
  const nameOf = (list) => (id) => list.find((p) => p.id === id).name;
  const describe = (t) => t.expenses.map((e) => ({
    description: e.description, amount: e.amount, date: e.date, addedVia: e.addedVia, createdAt: e.createdAt,
    paidBy: nameOf(t.people)(e.paidBy), splitAmong: e.splitAmong.map(nameOf(t.people)).sort(),
    shares: e.shares && Object.fromEntries(Object.entries(e.shares).map(([id, v]) => [nameOf(t.people)(id), Number(v)])),
  }));
  assert.deepEqual(describe(imported), describe(source));

  // Alice can't see Bob's copy
  assert.equal(ok(await alice.from("trips").select("id").eq("id", bobTripId)).length, 0);
});

test("import: importing the same file again creates another trip and leaves existing ones untouched", { skip }, async () => {
  const second = ok(await bob.rpc("import_trip", { p_data: exported }));
  assert.notEqual(second, bobTripId);
  assert.equal((await loadTrip(bob, bobTripId)).expenses.length, 2);
  assert.equal((await loadTrip(alice, aliceTrip)).expenses.length, 2);
});

test("import: a failure rolls back everything", { skip }, async () => {
  const count = async (table) => ok(await bob.from(table).select("id")).length;
  const before = [await count("trips"), await count("people"), await count("expenses")];
  const bad = structuredClone(exported);
  bad.expenses[1].paidBy = "missing";
  const { error } = await bob.rpc("import_trip", { p_data: bad });
  assert.match(error.message, /Expense #2: the payer isn't in the people list/);
  const bad2 = structuredClone(exported);
  bad2.expenses[1].split = { type: "exact", shares: { p1: 1 } };
  assert.match((await bob.rpc("import_trip", { p_data: bad2 })).error.message, /Expense #2: Split amounts/);
  assert.deepEqual([await count("trips"), await count("people"), await count("expenses")], before);
});

test("import: rejects unsupported versions, invalid data and anonymous callers", { skip }, async () => {
  assert.match((await bob.rpc("import_trip", { p_data: { ...exported, schemaVersion: 2 } })).error.message, /Unsupported trip file version/);
  assert.match((await bob.rpc("import_trip", { p_data: { hello: "world" } })).error.message, /not a SplitTripAR trip file/);
  assert.match((await bob.rpc("import_trip", { p_data: { ...exported, trip: { name: "" } } })).error.message, /trip name/);
  const badDate = structuredClone(exported);
  badDate.expenses[0].date = "2026-02-30";
  assert.match((await bob.rpc("import_trip", { p_data: badDate })).error.message, /Expense #1: invalid date/);
  const badAmt = structuredClone(exported);
  badAmt.expenses[0].amount = -1;
  assert.match((await bob.rpc("import_trip", { p_data: badAmt })).error.message, /Expense #1: invalid amount/);
  assert.match((await anon.rpc("import_trip", { p_data: exported })).error.message, /permission denied/);
});

test("import: an exported trip with no expenses imports cleanly", { skip }, async () => {
  const empty = { ...exported, trip: { name: "Empty" }, expenses: [] };
  const id = ok(await bob.rpc("import_trip", { p_data: empty }));
  const t = await loadTrip(bob, id);
  assert.equal(t.people.length, 3);
  assert.equal(t.expenses.length, 0);
});
