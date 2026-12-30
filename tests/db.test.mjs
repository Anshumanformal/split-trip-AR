// Integration tests against a real Supabase database with supabase/schema.sql applied.
// Opt-in: SUPABASE_TEST_URL=... SUPABASE_TEST_KEY=<publishable key> npm test
// Uses throwaway sign-ups, so email confirmation must be off (the default for `supabase start`).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { buildTripExport, parseTripFile } from "../lib/tripFile.js";
import { computeSettlements, computeTotals } from "../lib/calc.js";
import { todayISO } from "../lib/format.js";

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
  splitAmong: r.split_among, shares: r.shares, addedVia: r.added_via, kind: r.kind, createdAt: Date.parse(r.created_at),
  category: r.category, notes: r.notes ?? "", splitMode: r.split_mode, splitWeights: r.split_weights,
  originalAmount: r.original_amount == null ? null : Number(r.original_amount), originalCurrency: r.original_currency,
  conversionRate: r.conversion_rate == null ? null : Number(r.conversion_rate),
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
  const trip = ok(await c.from("trips").select("id,name,owner_id,currency").eq("id", tripId).single());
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
    p_token: ok(await alice.from("share_links").insert({ trip_id: aliceTrip, permission: "editable" }).select("token").single()).token,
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

// ---------- Trip lock & share link permissions ----------

const errOf = async (p) => (await p).error?.message ?? "";
const LOCKED = /locked/;
const READONLY = /readonly access/;

async function lockFixture() {
  const tripId = ok(await alice.from("trips").insert({ name: "Manali Trip" }).select("id").single()).id;
  const [p1, p2] = ok(await alice.from("people").insert(["Asha", "Ravi"].map((name) => ({ trip_id: tripId, name }))).select("id"));
  const exp = ok(await alice.from("expenses").insert({
    trip_id: tripId, description: "Fuel", amount: 50, paid_by: p1.id, expense_date: "2026-12-12", split_among: [p1.id, p2.id],
  }).select("*").single());
  const link = (permission) => alice.from("share_links").insert({ trip_id: tripId, permission }).select("*").single().then(ok);
  const [editable, readonly] = [await link("editable"), await link("readonly")];
  return { tripId, p1: p1.id, p2: p2.id, exp, editable, readonly };
}

const addViaLink = (token, f, description = "Snacks") => anon.rpc("trip_add_expense", {
  p_token: token, p_description: description, p_amount: 10, p_paid_by: f.p1, p_date: "2026-12-12",
  p_split_among: [f.p1, f.p2], p_shares: null,
});
const editViaLink = (token, f, description) => anon.rpc("trip_update_expense", {
  p_token: token, p_id: f.exp.id, p_description: description, p_amount: 50, p_paid_by: f.p1, p_date: "2026-12-12",
  p_split_among: [f.p1, f.p2], p_shares: null,
});

let lf;

test("links: tokens are generated by the server and ownership can't be spoofed", { skip }, async () => {
  lf = await lockFixture();
  assert.ok(lf.editable.token.length >= 32);
  assert.notEqual(lf.editable.token, lf.readonly.token);
  const forced = ok(await alice.from("share_links").insert({ trip_id: lf.tripId, token: "x".repeat(40), revoked_at: "2020-01-01" }).select("*").single());
  assert.notEqual(forced.token, "x".repeat(40));
  assert.equal(forced.permission, "readonly"); // default
  assert.equal(forced.revoked_at, null);
  // Bob can't create, see or change Alice's links
  assert.match(await errOf(bob.from("share_links").insert({ trip_id: lf.tripId, permission: "editable" })), /row-level security/);
  assert.equal(ok(await bob.from("share_links").select("id").eq("trip_id", lf.tripId)).length, 0);
  assert.equal(ok(await bob.from("share_links").update({ permission: "editable" }).eq("id", lf.readonly.id).select("id")).length, 0);
  assert.match(await errOf(anon.from("share_links").select("id")), /permission denied/);
});

test("links: editable link can view, add and edit while the trip is open", { skip }, async () => {
  const view = ok(await anon.rpc("trip_by_token", { p_token: lf.editable.token }));
  assert.equal(view.permission, "editable");
  assert.equal(view.trip.is_locked, false);
  assert.equal(view.trip.owner_id, undefined);
  ok(await addViaLink(lf.editable.token, lf));
  ok(await anon.rpc("trip_add_person", { p_token: lf.editable.token, p_name: "Meera" }));
  const edited = ok(await editViaLink(lf.editable.token, lf, "Fuel + toll"));
  assert.equal(edited.id, lf.exp.id);
  assert.equal(edited.added_via, "owner");
});

test("links: readonly link can view but not change anything", { skip }, async () => {
  const view = ok(await anon.rpc("trip_by_token", { p_token: lf.readonly.token }));
  assert.equal(view.permission, "readonly");
  assert.equal(view.expenses.length, 2);
  assert.match(await errOf(addViaLink(lf.readonly.token, lf)), READONLY);
  assert.match(await errOf(editViaLink(lf.readonly.token, lf, "nope")), READONLY);
  assert.match(await errOf(anon.rpc("trip_add_person", { p_token: lf.readonly.token, p_name: "X" })), READONLY);
  // No way to pass a permission in the request, and link users can't touch tables directly.
  assert.match(await errOf(anon.rpc("trip_add_expense", { p_token: lf.readonly.token, p_permission: "editable" })), /function|schema cache/);
  assert.match(await errOf(anon.from("expenses").delete().eq("id", lf.exp.id)), /permission denied/);
  assert.match(await errOf(anon.rpc("link_trip", { p_token: lf.readonly.token, p_write: false })), /permission denied/);
});

test("links: an editable link can't edit expenses of another trip", { skip }, async () => {
  const r = await anon.rpc("trip_update_expense", {
    p_token: lf.editable.token, p_id: hotel.id, p_description: "hijack", p_amount: 1, p_paid_by: lf.p1,
    p_date: "2026-12-12", p_split_among: [lf.p1], p_shares: null,
  });
  assert.match(r.error.message, /no longer exists/);
});

test("lock: non-admins can't lock or unlock", { skip }, async () => {
  assert.equal(ok(await bob.from("trips").update({ is_locked: true }).eq("id", lf.tripId).select("id")).length, 0);
  assert.match(await errOf(anon.from("trips").update({ is_locked: true }).eq("id", lf.tripId)), /permission denied/);
  assert.equal(ok(await alice.from("trips").select("is_locked").eq("id", lf.tripId).single()).is_locked, false);
});

test("lock: admin locks the trip; lock time and admin are recorded by the server", { skip }, async () => {
  const { data: me } = await alice.auth.getUser();
  const t = ok(await alice.from("trips").update({ is_locked: true, locked_by: crypto.randomUUID(), locked_at: "2000-01-01" })
    .eq("id", lf.tripId).select("*").single());
  assert.equal(t.is_locked, true);
  assert.equal(t.locked_by, me.user.id);
  assert.ok(Date.now() - Date.parse(t.locked_at) < 60_000);
});

test("lock: a locked trip rejects every change, from the admin and from editable links", { skip }, async () => {
  const counts = async () => [
    ok(await alice.from("expenses").select("id").eq("trip_id", lf.tripId)).length,
    ok(await alice.from("people").select("id").eq("trip_id", lf.tripId)).length,
  ];
  const before = await counts();
  // Admin, direct table access
  assert.match(await errOf(alice.from("expenses").insert({
    trip_id: lf.tripId, description: "x", amount: 1, paid_by: lf.p1, expense_date: "2026-12-12", split_among: [lf.p1],
  })), LOCKED);
  assert.match(await errOf(alice.from("expenses").update({ description: "x" }).eq("id", lf.exp.id)), LOCKED);
  assert.match(await errOf(alice.from("expenses").delete().eq("id", lf.exp.id)), LOCKED);
  assert.match(await errOf(alice.from("people").insert({ trip_id: lf.tripId, name: "Late" })), LOCKED);
  assert.match(await errOf(alice.from("people").delete().eq("id", lf.p2)), LOCKED);
  assert.match(await errOf(alice.from("trips").update({ name: "Renamed" }).eq("id", lf.tripId)), LOCKED);
  assert.match(await errOf(alice.from("trips").update({ description: "Changed" }).eq("id", lf.tripId)), LOCKED);
  assert.match(await errOf(alice.from("trips").delete().eq("id", lf.tripId)), LOCKED);
  // Editable link
  assert.match(await errOf(addViaLink(lf.editable.token, lf)), LOCKED);
  assert.match(await errOf(editViaLink(lf.editable.token, lf, "x")), LOCKED);
  assert.match(await errOf(anon.rpc("trip_add_person", { p_token: lf.editable.token, p_name: "Late" })), LOCKED);
  assert.deepEqual(await counts(), before);
  const t = ok(await alice.from("trips").select("name").eq("id", lf.tripId).single());
  assert.equal(t.name, "Manali Trip");
  assert.equal(ok(await alice.from("expenses").select("description").eq("id", lf.exp.id).single()).description, "Fuel + toll");
});

test("lock: a locked trip stays viewable and exportable", { skip }, async () => {
  for (const token of [lf.editable.token, lf.readonly.token]) {
    const view = ok(await anon.rpc("trip_by_token", { p_token: token }));
    assert.equal(view.trip.is_locked, true);
    assert.equal(view.expenses.length, 2);
  }
  const data = await loadTrip(alice, lf.tripId);
  const file = buildTripExport(data);
  assert.equal(file.expenses.length, 2);
  // The export imports as a new, unlocked trip.
  const copy = ok(await bob.rpc("import_trip", { p_data: JSON.parse(JSON.stringify(file)) }));
  assert.equal(ok(await bob.from("trips").select("is_locked").eq("id", copy).single()).is_locked, false);
});

test("lock: the admin can still manage links while locked", { skip }, async () => {
  const l = ok(await alice.from("share_links").update({ permission: "editable" }).eq("id", lf.readonly.id).select("*").single());
  assert.equal(l.permission, "editable");
  assert.match(await errOf(addViaLink(lf.readonly.token, lf)), LOCKED); // lock still wins
  ok(await alice.from("share_links").update({ permission: "readonly" }).eq("id", lf.readonly.id));
});

test("lock: unlocking restores each link's own permission", { skip }, async () => {
  const t = ok(await alice.from("trips").update({ is_locked: false }).eq("id", lf.tripId).select("*").single());
  assert.equal(t.is_locked, false);
  assert.ok(t.locked_at, "last lock time is kept");
  ok(await addViaLink(lf.editable.token, lf, "After unlock"));
  assert.match(await errOf(addViaLink(lf.readonly.token, lf)), READONLY);
  ok(await alice.from("trips").update({ name: "Manali Trip 2026" }).eq("id", lf.tripId));
});

test("links: changing permission takes effect immediately; revoked links stop working (undo window aside)", { skip }, async () => {
  ok(await alice.from("share_links").update({ permission: "readonly" }).eq("id", lf.editable.id));
  assert.match(await errOf(addViaLink(lf.editable.token, lf)), READONLY);
  ok(await alice.from("share_links").update({ permission: "editable" }).eq("id", lf.editable.id));
  ok(await addViaLink(lf.editable.token, lf, "Re-enabled"));

  ok(await alice.from("share_links").update({ revoked_at: new Date().toISOString() }).eq("id", lf.editable.id));
  assert.match(await errOf(anon.rpc("trip_by_token", { p_token: lf.editable.token })), /invalid or has been revoked/);
  assert.match(await errOf(addViaLink(lf.editable.token, lf)), /invalid or has been revoked/);
  // Undo of a revoke: the owner can restore it shortly after, with the same permission only.
  assert.match(await errOf(alice.from("share_links").update({ revoked_at: null, permission: "readonly" }).eq("id", lf.editable.id)), /revoked/);
  assert.match(await errOf(alice.from("share_links").update({ permission: "readonly" }).eq("id", lf.editable.id)), /revoked/);
  assert.equal(ok(await bob.from("share_links").update({ revoked_at: null }).eq("id", lf.editable.id).select("id")).length, 0);
  assert.match(await errOf(anon.from("share_links").update({ revoked_at: null }).eq("id", lf.editable.id)), /permission denied/);
  const restored = ok(await alice.from("share_links").update({ revoked_at: null }).eq("id", lf.editable.id).select("*").single());
  assert.equal(restored.permission, "editable");
  ok(await addViaLink(lf.editable.token, lf, "After restore"));
  ok(await alice.from("share_links").update({ revoked_at: new Date().toISOString() }).eq("id", lf.editable.id));
  assert.match(await errOf(addViaLink(lf.editable.token, lf)), /invalid or has been revoked/);
  assert.match(await errOf(alice.from("share_links").update({ token: "y".repeat(40) }).eq("id", lf.readonly.id)), /Only a link's permission/);
  assert.match(await errOf(anon.rpc("trip_by_token", { p_token: "not-a-real-token" })), /invalid or has been revoked/);
});

test("lock: a change in progress finishes before the lock, and nothing gets in after it", { skip }, async () => {
  // Fire a burst of link writes and a lock at the same time: every write either
  // committed before the lock or was rejected; none land after it.
  const link = ok(await alice.from("share_links").insert({ trip_id: lf.tripId, permission: "editable" }).select("token").single());
  const writes = Array.from({ length: 10 }, (_, i) => addViaLink(link.token, lf, `Race ${i}`));
  const lock = alice.from("trips").update({ is_locked: true }).eq("id", lf.tripId).select("locked_at").single();
  const [results] = [await Promise.all(writes), ok(await lock)];
  for (const r of results) if (r.error) assert.match(r.error.message, LOCKED);
  const rows = ok(await alice.from("expenses").select("id").eq("trip_id", lf.tripId).like("description", "Race %"));
  assert.equal(rows.length, results.filter((r) => !r.error).length);
  assert.match(await errOf(addViaLink(link.token, lf, "Race late")), LOCKED);
  assert.equal(ok(await alice.from("expenses").select("id").eq("trip_id", lf.tripId).like("description", "Race %")).length, rows.length);
  ok(await alice.from("trips").update({ is_locked: false }).eq("id", lf.tripId));
});

// ---------- Mark as paid & auto-lock ----------

async function settleFixture() {
  const tripId = ok(await alice.from("trips").insert({ name: "Coorg Trip" }).select("id").single()).id;
  const ppl = ok(await alice.from("people").insert(["Asha", "Ravi", "Meena"].map((name) => ({ trip_id: tripId, name }))).select("id,name"));
  const [a, b, c] = ppl.map((p) => p.id);
  // 100.01 split 3 ways exercises the leftover-paise rule; the exact split exercises shares.
  ok(await alice.from("expenses").insert([
    { trip_id: tripId, description: "Hotel", amount: 100.01, paid_by: a, expense_date: "2026-12-12", split_among: [b, a, c] },
    { trip_id: tripId, description: "Cab", amount: 90, paid_by: b, expense_date: "2026-12-13", split_among: [a, c], shares: { [a]: 30, [c]: 60 } },
  ]));
  const token = ok(await alice.from("share_links").insert({ trip_id: tripId, permission: "editable" }).select("token").single()).token;
  return { tripId, a, b, c, people: ppl, token };
}

const pending = async (c, f) => {
  const exp = ok(await c.from("expenses").select("*").eq("trip_id", f.tripId).order("created_at")).map(toExpense);
  return computeSettlements(computeTotals(f.people, exp));
};
const markPaid = (c, f, s, amt = s.amt / 100) => c.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: s.from, p_to: s.to, p_amount: amt });

let sf;

test("settle: database balances match the app's calculation exactly", { skip }, async () => {
  sf = await settleFixture();
  const exp = ok(await alice.from("expenses").select("*").eq("trip_id", sf.tripId)).map(toExpense);
  const js = computeTotals(sf.people, exp);
  const db = ok(await alice.rpc("trip_balances", { p_trip: sf.tripId }));
  assert.equal(db.length, 3);
  for (const r of db) assert.equal(Number(r.bal), js[r.person_id].paid - js[r.person_id].share);
});

test("settle: only the admin can mark a payment as paid", { skip }, async () => {
  const [s] = await pending(alice, sf);
  assert.match(await errOf(markPaid(bob, sf, s)), /Only the trip admin/);
  assert.match(await errOf(markPaid(anon, sf, s)), /permission denied/);
  // Editable links can't create payments or turn an expense into one.
  const row = ok(await anon.rpc("trip_add_expense", {
    p_token: sf.token, p_description: "Tea", p_amount: 3, p_paid_by: sf.a, p_date: "2026-12-13", p_split_among: [sf.a, sf.b, sf.c], p_shares: null,
  }));
  assert.equal(row.kind, "expense");
  ok(await alice.from("expenses").delete().eq("id", row.id));
});

test("settle: overpaying or paying the wrong way is rejected", { skip }, async () => {
  const [s] = await pending(alice, sf);
  assert.match(await errOf(markPaid(alice, sf, s, (s.amt + 1) / 100)), /Balances have changed/);
  assert.match(await errOf(markPaid(alice, sf, { from: s.to, to: s.from, amt: s.amt })), /Balances have changed/);
  assert.match(await errOf(markPaid(alice, sf, s, 0)), /Invalid amount/);
});

test("settle: paying the last balance locks the trip; earlier payments don't", { skip }, async () => {
  let list = await pending(alice, sf);
  assert.ok(list.length >= 2, "fixture should need several payments");
  while (list.length) {
    const res = ok(await markPaid(alice, sf, list[0]));
    assert.equal(res.expense.kind, "settlement");
    assert.deepEqual(res.expense.split_among, [list[0].to]);
    list = await pending(alice, sf);
    assert.equal(res.trip.is_locked, list.length === 0);
  }
  const trip = ok(await alice.from("trips").select("is_locked,locked_at,locked_by").eq("id", sf.tripId).single());
  const { data: me } = await alice.auth.getUser();
  assert.equal(trip.is_locked, true);
  assert.ok(trip.locked_at);
  assert.equal(trip.locked_by, me.user.id);
  const view = ok(await anon.rpc("trip_by_token", { p_token: sf.token }));
  assert.equal(view.trip.is_locked, true);
  assert.ok(view.expenses.some((e) => e.kind === "settlement"));
});

test("settle: payments are protected while locked and keep their kind", { skip }, async () => {
  const pay = ok(await alice.from("expenses").select("*").eq("trip_id", sf.tripId).eq("kind", "settlement").limit(1).single());
  assert.match(await errOf(alice.from("expenses").delete().eq("id", pay.id)), /locked/);
  ok(await alice.from("trips").update({ is_locked: false }).eq("id", sf.tripId));
  // A payment can't be edited through a link, or changed into an expense.
  assert.match(await errOf(anon.rpc("trip_update_expense", {
    p_token: sf.token, p_id: pay.id, p_description: "x", p_amount: 1, p_paid_by: sf.a, p_date: "2026-12-13", p_split_among: [sf.b], p_shares: null,
  })), /no longer exists/);
  const after = ok(await alice.from("expenses").update({ kind: "expense" }).eq("id", pay.id).select("kind").single());
  assert.equal(after.kind, "settlement");
  assert.match(await errOf(alice.from("expenses").update({ split_among: [pay.paid_by] }).eq("id", pay.id)), /one person to one other/);
  // Undoing a payment reopens a balance.
  ok(await alice.from("expenses").delete().eq("id", pay.id));
  assert.ok((await pending(alice, sf)).length > 0);
});

test("settle: export and import keep payments as payments", { skip }, async () => {
  const source = await loadTrip(alice, sf.tripId);
  const file = JSON.parse(JSON.stringify(buildTripExport(source)));
  assert.ok(file.expenses.some((e) => e.kind === "settlement"));
  const id = ok(await bob.rpc("import_trip", { p_data: file }));
  const copy = await loadTrip(bob, id);
  assert.equal(copy.expenses.filter((e) => e.kind === "settlement").length, source.expenses.filter((e) => e.kind === "settlement").length);
  file.expenses[0].kind = "refund";
  assert.match(await errOf(bob.rpc("import_trip", { p_data: file })), /invalid "kind"/);
});

test("undo: unmarking a payment is admin only and reopens a locked trip in one step", { skip }, async () => {
  const f = await settleFixture();
  let list = await pending(alice, f);
  let last;
  while (list.length) {
    last = ok(await markPaid(alice, f, list[0])).expense;
    list = await pending(alice, f);
  }
  assert.equal(ok(await alice.from("trips").select("is_locked").eq("id", f.tripId).single()).is_locked, true);

  assert.match(await errOf(bob.rpc("trip_unmark_paid", { p_expense: last.id })), /only the trip admin/);
  assert.match(await errOf(anon.rpc("trip_unmark_paid", { p_expense: last.id })), /permission denied/);
  const normal = ok(await alice.from("expenses").select("id").eq("trip_id", f.tripId).eq("kind", "expense").limit(1).single());
  assert.match(await errOf(alice.rpc("trip_unmark_paid", { p_expense: normal.id })), /no longer exists/);

  const res = ok(await alice.rpc("trip_unmark_paid", { p_expense: last.id }));
  assert.equal(res.reopened, true);
  assert.equal(res.trip.is_locked, false);
  assert.ok(res.trip.locked_at, "lock history is kept");
  assert.equal(ok(await alice.from("expenses").select("id").eq("id", last.id)).length, 0);
  assert.equal((await pending(alice, f)).length, 1);
  // Unmarking twice (e.g. a double click) fails cleanly instead of doing anything else.
  assert.match(await errOf(alice.rpc("trip_unmark_paid", { p_expense: last.id })), /no longer exists/);

  // Undoing the unmark marks it paid again, which locks the trip again.
  const [again] = await pending(alice, f);
  assert.equal(ok(await markPaid(alice, f, again)).trip.is_locked, true);

  // On an open trip, unmarking just removes the payment.
  ok(await alice.from("trips").update({ is_locked: false }).eq("id", f.tripId));
  const pay = ok(await alice.from("expenses").select("id").eq("trip_id", f.tripId).eq("kind", "settlement").limit(1).single());
  const res2 = ok(await alice.rpc("trip_unmark_paid", { p_expense: pay.id }));
  assert.equal(res2.reopened, false);
  assert.equal(res2.trip.is_locked, false);
});

test("undo: a deleted expense or person comes back exactly as it was", { skip }, async () => {
  const f = await settleFixture();
  const viaLink = ok(await anon.rpc("trip_add_expense", {
    p_token: f.token, p_description: "Lunch", p_amount: 10, p_paid_by: f.b, p_date: "2026-12-13", p_split_among: [f.a, f.b], p_shares: null,
  }));
  const before = toExpense(viaLink);
  ok(await alice.from("expenses").delete().eq("id", before.id));
  const back = ok(await alice.from("expenses").insert({
    id: before.id, trip_id: f.tripId, description: before.description, amount: before.amount, paid_by: before.paidBy,
    expense_date: before.date, split_among: before.splitAmong, shares: before.shares, added_via: before.addedVia,
    created_at: new Date(before.createdAt).toISOString(),
  }).select("*").single());
  assert.deepEqual(toExpense(back), before);
  // Undo never works around a lock or another owner's trip.
  ok(await alice.from("expenses").delete().eq("id", before.id));
  ok(await alice.from("trips").update({ is_locked: true }).eq("id", f.tripId));
  assert.match(await errOf(alice.from("expenses").insert({ id: before.id, trip_id: f.tripId, description: "x", amount: 1, paid_by: f.a, expense_date: "2026-12-13", split_among: [f.a] })), /locked/);
  ok(await alice.from("trips").update({ is_locked: false }).eq("id", f.tripId));
  assert.match(await errOf(bob.from("expenses").insert({ id: before.id, trip_id: f.tripId, description: "x", amount: 1, paid_by: f.a, expense_date: "2026-12-13", split_among: [f.a] })), /row-level security|not part of this trip/);

  const p = ok(await alice.from("people").insert({ trip_id: f.tripId, name: "Dev" }).select("id,name").single());
  ok(await alice.from("people").delete().eq("id", p.id));
  assert.deepEqual(ok(await alice.from("people").insert({ id: p.id, trip_id: f.tripId, name: p.name }).select("id,name").single()), p);
});

test("settle: a payment is dated with the caller's local date; far-off dates are rejected", { skip }, async () => {
  const f = await settleFixture();
  const [s] = await pending(alice, f);
  const call = (p_date) => alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: s.from, p_to: s.to, p_amount: 1, p_date });
  assert.match(await errOf(call("2020-01-01")), /Invalid payment date/);
  const res = ok(await call(todayISO()));
  assert.equal(res.expense.expense_date, todayISO());
});

// ---------- Deleting people ----------

test("people: someone used in an expense can't be deleted; deleting the whole trip still works", { skip }, async () => {
  const f = await settleFixture(); // a paid Hotel (split by everyone); b paid Cab split between a and c
  const d = ok(await alice.from("people").insert({ trip_id: f.tripId, name: "Dev" }).select("id").single()).id;
  ok(await alice.from("expenses").insert({
    trip_id: f.tripId, description: "Snacks", amount: 10, paid_by: f.a, expense_date: "2026-12-13", split_among: [f.a, d], shares: { [f.a]: 4, [d]: 6 },
  }));
  assert.match(await errOf(alice.from("people").delete().eq("id", f.b)), /Ravi is used in an expense/); // payer
  assert.match(await errOf(alice.from("people").delete().eq("id", f.c)), /Meena is used in an expense/); // split only
  assert.match(await errOf(alice.from("people").delete().eq("id", d)), /Dev is used in an expense/); // exact split only
  assert.equal(ok(await alice.from("people").select("id").eq("trip_id", f.tripId)).length, 4);
  assert.equal(ok(await alice.from("expenses").select("id").eq("trip_id", f.tripId)).length, 3);

  const unused = ok(await alice.from("people").insert({ trip_id: f.tripId, name: "Zoe" }).select("id").single()).id;
  ok(await alice.from("people").delete().eq("id", unused));

  ok(await alice.from("trips").delete().eq("id", f.tripId));
  assert.equal(ok(await alice.from("trips").select("id").eq("id", f.tripId)).length, 0);
  assert.equal(ok(await alice.from("people").select("id").eq("trip_id", f.tripId)).length, 0);
  assert.equal(ok(await alice.from("expenses").select("id").eq("trip_id", f.tripId)).length, 0);
});

// ---------- Legacy link columns & link limits ----------

test("links: the legacy share_token / link_enabled columns can't be set by owners", { skip }, async () => {
  const t = ok(await alice.from("trips").insert({ name: "Legacy", share_token: "z".repeat(40), link_enabled: false }).select("*").single());
  assert.equal(t.share_token, null);
  assert.equal(t.link_enabled, true);
  assert.match(await errOf(alice.from("trips").update({ share_token: "z".repeat(40) }).eq("id", t.id)), /Share links are managed/);
  assert.match(await errOf(alice.from("trips").update({ link_enabled: false }).eq("id", t.id)), /Share links are managed/);
  assert.equal(ok(await alice.from("trips").select("share_token").eq("id", t.id).single()).share_token, null);
  ok(await alice.from("trips").delete().eq("id", t.id));
});

test("links: restoring a revoked link counts towards the 20 active links limit", { skip }, async () => {
  const tripId = ok(await alice.from("trips").insert({ name: "Many links" }).select("id").single()).id;
  const links = ok(await alice.from("share_links").insert(Array.from({ length: 20 }, () => ({ trip_id: tripId }))).select("id"));
  assert.match(await errOf(alice.from("share_links").insert({ trip_id: tripId })), /at most 20 active links/);
  ok(await alice.from("share_links").update({ revoked_at: new Date().toISOString() }).eq("id", links[0].id));
  ok(await alice.from("share_links").insert({ trip_id: tripId }));
  assert.match(await errOf(alice.from("share_links").update({ revoked_at: null }).eq("id", links[0].id)), /at most 20 active links/);
  ok(await alice.from("share_links").update({ revoked_at: new Date().toISOString() }).eq("id", links[1].id));
  ok(await alice.from("share_links").update({ revoked_at: null }).eq("id", links[0].id));
  ok(await alice.from("trips").delete().eq("id", tripId));
});

// ---------- Families ----------
// Expenses stay per person (per head); balances and settling up are grouped by family.

async function familyFixture() {
  const tripId = ok(await alice.from("trips").insert({ name: "Ooty Trip" }).select("id").single()).id;
  const ppl = ok(await alice.from("people").insert([
    { name: "A", family: "Sharma" }, { name: "B", family: " sharma " },
    { name: "C", family: "Iyer" }, { name: "D", family: "IYER" }, { name: "E", family: "Iyer family" }, // all one family
  ].map((p) => ({ trip_id: tripId, ...p }))).select("id,name,family"));
  const [a, b, c, d, e] = ppl.map((p) => p.id);
  const token = ok(await alice.from("share_links").insert({ trip_id: tripId, permission: "editable" }).select("token").single()).token;
  return { tripId, a, b, c, d, e, people: ppl, token };
}

test("families: labels are trimmed and collapsed, empty means none, max 40 characters", { skip }, async () => {
  const tripId = ok(await alice.from("trips").insert({ name: "Family labels" }).select("id").single()).id;
  const p = ok(await alice.from("people").insert({ trip_id: tripId, name: "Kiran", family: "  The   Rao\tFamily " }).select("id,family").single());
  assert.equal(p.family, "The Rao Family");
  assert.equal(ok(await alice.from("people").insert({ trip_id: tripId, name: "Solo", family: "   " }).select("family").single()).family, null);
  assert.equal(ok(await alice.from("people").insert({ trip_id: tripId, name: "None" }).select("family").single()).family, null);
  assert.match(await errOf(alice.from("people").insert({ trip_id: tripId, name: "Long", family: "x".repeat(41) })), /at most 40 characters/);
  assert.equal(ok(await alice.from("people").insert({ trip_id: tripId, name: "Max", family: ` ${"y".repeat(40)} ` }).select("family").single()).family, "y".repeat(40));
  // The owner can change or clear a family; others can't.
  assert.equal(ok(await alice.from("people").update({ family: "Rao" }).eq("id", p.id).select("family").single()).family, "Rao");
  assert.match(await errOf(alice.from("people").update({ family: "z".repeat(41) }).eq("id", p.id)), /at most 40 characters/);
  assert.equal(ok(await bob.from("people").update({ family: "Hijack" }).eq("id", p.id).select("id")).length, 0);
  assert.match(await errOf(anon.from("people").update({ family: "Hijack" }).eq("id", p.id)), /permission denied/);
  assert.equal(ok(await alice.from("people").update({ family: "" }).eq("id", p.id).select("family").single()).family, null);
  ok(await alice.from("trips").delete().eq("id", tripId));
});

test("families: share links see families and can add a person with a family", { skip }, async () => {
  const f = await familyFixture();
  const view = ok(await anon.rpc("trip_by_token", { p_token: f.token }));
  assert.deepEqual(view.people.map((p) => [p.name, p.family]), [["A", "Sharma"], ["B", "sharma"], ["C", "Iyer"], ["D", "IYER"], ["E", "Iyer family"]]);
  const added = ok(await anon.rpc("trip_add_person", { p_token: f.token, p_name: "F", p_family: "  Iyer  " }));
  assert.equal(added.family, "Iyer");
  const solo = ok(await anon.rpc("trip_add_person", { p_token: f.token, p_name: "G" })); // old call shape still works
  assert.equal(solo.family, null);
  assert.match(await errOf(anon.rpc("trip_add_person", { p_token: f.token, p_name: "H", p_family: "q".repeat(41) })), /at most 40 characters/);
  // Link users have no way to change an existing person's family.
  assert.match(await errOf(anon.from("people").update({ family: "Other" }).eq("id", f.a)), /permission denied/);
  const after = ok(await anon.rpc("trip_by_token", { p_token: f.token }));
  assert.equal(after.people.length, 7);
  assert.equal(after.people.find((p) => p.id === f.a).family, "Sharma");
});

test("families: a family can't be changed while the trip is locked", { skip }, async () => {
  const f = await familyFixture();
  ok(await alice.from("trips").update({ is_locked: true }).eq("id", f.tripId));
  assert.match(await errOf(alice.from("people").update({ family: "Other" }).eq("id", f.a)), LOCKED);
  assert.match(await errOf(anon.rpc("trip_add_person", { p_token: f.token, p_name: "Late", p_family: "Iyer" })), LOCKED);
  assert.equal(ok(await alice.from("people").select("family").eq("id", f.a).single()).family, "Sharma");
  ok(await alice.from("trips").update({ is_locked: false }).eq("id", f.tripId));
  assert.equal(ok(await alice.from("people").update({ family: "Other" }).eq("id", f.a).select("family").single()).family, "Other");
});

test("families: import keeps families and rejects invalid ones", { skip }, async () => {
  const file = {
    format: "splittripar-trip", schemaVersion: 1, trip: { name: "Imported families" },
    people: [{ key: "p1", name: "A", family: " Sharma  Family " }, { key: "p2", name: "B", family: null }, { key: "p3", name: "C" }],
    expenses: [{ description: "Lunch", amount: 30, date: "2026-12-12", paidBy: "p1", split: { type: "equal", among: ["p1", "p2", "p3"] } }],
  };
  const id = ok(await bob.rpc("import_trip", { p_data: file }));
  const ppl = ok(await bob.from("people").select("name,family").eq("trip_id", id).order("created_at"));
  assert.deepEqual(ppl.map((p) => [p.name, p.family]), [["A", "Sharma Family"], ["B", null], ["C", null]]);
  assert.match(await errOf(bob.rpc("import_trip", { p_data: { ...file, people: [{ key: "p1", name: "A", family: 5 }] } })), /Person #1: invalid family/);
  assert.match(await errOf(bob.rpc("import_trip", { p_data: { ...file, people: [{ key: "p1", name: "A", family: "f".repeat(41) }] } })), /Person #1: family name must be at most 40/);
});

test("families: settling between families locks the trip even though individuals aren't even", { skip }, async () => {
  const f = await familyFixture();
  ok(await alice.from("expenses").insert({
    trip_id: f.tripId, description: "Resort", amount: 1000, paid_by: f.a, expense_date: "2026-12-12", split_among: [f.a, f.b, f.c, f.d, f.e],
  }));
  const fams = Object.fromEntries(ok(await alice.rpc("trip_family_balances", { p_trip: f.tripId })).map((r) => [r.family_key, Number(r.bal)]));
  assert.deepEqual(fams, { "f:sharma": 60000, "f:iyer": -60000 });
  // Same family: no more than B owes A personally. Overpaying a family's debt: rejected.
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.b, p_to: f.a, p_amount: 200.01 })), /Balances have changed/);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.a, p_to: f.b, p_amount: 1 })), /Balances have changed/);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.c, p_to: f.a, p_amount: 600.01 })), /Balances have changed/);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.a, p_to: f.c, p_amount: 1 })), /Balances have changed/);
  // C alone owes only 200, but pays the whole Iyer family's 600 to A (who is owed 800 personally).
  const res = ok(await alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.c, p_to: f.a, p_amount: 600 }));
  assert.equal(res.trip.is_locked, true);
  const bal = Object.fromEntries(ok(await alice.rpc("trip_balances", { p_trip: f.tripId })).map((r) => [r.person_id, Number(r.bal)]));
  assert.deepEqual([f.a, f.b, f.c, f.d, f.e].map((id) => bal[id]), [20000, -20000, 40000, -20000, -20000]);
});

test("families: members who give each other money must also be square before the trip locks", { skip }, async () => {
  const f = await familyFixture();
  ok(await alice.from("expenses").insert({
    trip_id: f.tripId, description: "Resort", amount: 1000, paid_by: f.a, expense_date: "2026-12-12", split_among: [f.a, f.b, f.c, f.d, f.e],
  }));
  // A gives B 100 inside the Sharma family: from now on the Sharmas settle inside too.
  const tr = ok(await alice.rpc("trip_add_transfer", { p_trip: f.tripId, p_token: null, p_from: f.a, p_to: f.b, p_amount: 100, p_date: "2026-12-13" }));
  assert.equal(tr.trip.is_locked, false);
  assert.deepEqual(ok(await alice.rpc("trip_tracked_families", { p_trip: f.tripId })).map((r) => r.family_key), ["f:sharma"]);
  // The families are square after this, but B still owes A 300, so the trip stays open.
  let res = ok(await alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.c, p_to: f.a, p_amount: 600 }));
  assert.equal(res.trip.is_locked, false);
  assert.equal(ok(await alice.rpc("trip_is_settled", { p_trip: f.tripId })), false);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.b, p_to: f.a, p_amount: 300.01 })), /Balances have changed/);
  res = ok(await alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.b, p_to: f.a, p_amount: 300 }));
  assert.equal(res.trip.is_locked, true);
  // Unmark reopens; settling it with money given instead locks again.
  const un = ok(await alice.rpc("trip_unmark_paid", { p_expense: res.expense.id }));
  assert.equal(un.reopened, true);
  const again = ok(await alice.rpc("trip_add_transfer", { p_trip: f.tripId, p_token: null, p_from: f.b, p_to: f.a, p_amount: 300, p_date: "2026-12-14" }));
  assert.equal(again.trip.is_locked, true);
  // Iyer members are uneven (C paid for D and E) but never settled inside, so that doesn't matter.
  const bal = Object.fromEntries(ok(await alice.rpc("trip_balances", { p_trip: f.tripId })).map((r) => [r.person_id, Number(r.bal)]));
  assert.deepEqual([f.a, f.b, f.c, f.d, f.e].map((id) => bal[id]), [0, 0, 40000, -20000, -20000]);
});

test("families: a partial family payment doesn't lock; people without a family settle as before", { skip }, async () => {
  const f = await familyFixture();
  const solo = ok(await alice.from("people").insert({ trip_id: f.tripId, name: "Solo" }).select("id").single()).id;
  ok(await alice.from("expenses").insert({
    trip_id: f.tripId, description: "Bus", amount: 600, paid_by: f.a, expense_date: "2026-12-12", split_among: [f.a, f.b, f.c, f.d, f.e, solo],
  }));
  // Sharma +400, Iyer -300, Solo -100
  assert.equal(ok(await alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.d, p_to: f.b, p_amount: 300 })).trip.is_locked, false);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: solo, p_to: f.a, p_amount: 100.01 })), /Balances have changed/);
  assert.equal(ok(await alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: solo, p_to: f.a, p_amount: 100 })).trip.is_locked, true);
});

// ---------- Share-link rate limits ----------

async function linkFixture(name) {
  const tripId = ok(await alice.from("trips").insert({ name }).select("id").single()).id;
  const [p1, p2] = ok(await alice.from("people").insert(["Asha", "Ravi"].map((n) => ({ trip_id: tripId, name: n }))).select("id"));
  const links = ok(await alice.from("share_links").insert([{ trip_id: tripId, permission: "editable" }, { trip_id: tripId, permission: "editable" }]).select("id,token"));
  return { tripId, p1: p1.id, p2: p2.id, link: links[0], other: links[1] };
}

const TOO_MANY_WRITES = /Too many changes from this link/;
const TOO_MANY_READS = /Too many requests for this link/;

test("rate limit: a link can make 30 changes a minute; other links aren't affected", { skip }, async () => {
  const f = await linkFixture("Rate writes");
  for (let i = 0; i < 30; i++) ok(await addViaLink(f.link.token, f, `W${i}`));
  const msg = await errOf(addViaLink(f.link.token, f, "One too many"));
  assert.match(msg, TOO_MANY_WRITES);
  assert.doesNotMatch(msg, /invalid|revoked/i); // the client treats those words as "access lost"
  assert.match(await errOf(anon.rpc("trip_add_person", { p_token: f.link.token, p_name: "Late" })), TOO_MANY_WRITES);
  // Reads are counted separately, and the other link of the same trip still works.
  assert.equal(ok(await anon.rpc("trip_by_token", { p_token: f.link.token })).expenses.length, 30);
  ok(await addViaLink(f.other.token, f, "Other link"));
  // The owner isn't rate limited.
  ok(await alice.from("expenses").insert({ trip_id: f.tripId, description: "Owner", amount: 1, paid_by: f.p1, expense_date: "2026-12-12", split_among: [f.p1] }));
});

test("rate limit: a link can be read 120 times a minute", { skip }, async () => {
  const f = await linkFixture("Rate reads");
  for (let i = 0; i < 6; i++) {
    const batch = await Promise.all(Array.from({ length: 20 }, () => anon.rpc("trip_by_token", { p_token: f.link.token })));
    for (const r of batch) ok(r);
  }
  const msg = await errOf(anon.rpc("trip_by_token", { p_token: f.link.token }));
  assert.match(msg, TOO_MANY_READS);
  assert.doesNotMatch(msg, /invalid|revoked/i);
  ok(await anon.rpc("trip_by_token", { p_token: f.other.token }));
  ok(await addViaLink(f.link.token, f, "Writes still allowed"));
  // Nobody can see or reset the counters.
  assert.match(await errOf(anon.from("link_rate_limits").select("*")), /permission denied/);
  assert.match(await errOf(alice.from("link_rate_limits").delete().eq("link_id", f.link.id)), /permission denied/);
});

// ---------- Size limits for every writer ----------

test("limits: the owner can't add a 51st person or a 2001st expense either", { skip }, async () => {
  const tripId = ok(await alice.from("trips").insert({ name: "Big trip" }).select("id").single()).id;
  const ppl = ok(await alice.from("people").insert(Array.from({ length: 50 }, (_, i) => ({ trip_id: tripId, name: `P${i}` }))).select("id"));
  assert.match(await errOf(alice.from("people").insert({ trip_id: tripId, name: "P50" })), /maximum of 50 people/);
  const a = ppl[0].id;
  const row = (i) => ({ trip_id: tripId, description: `E${i}`, amount: 1, paid_by: a, expense_date: "2026-12-12", split_among: [a] });
  assert.match(await errOf(alice.from("expenses").insert(Array.from({ length: 2001 }, (_, i) => row(i)))), /maximum of 2000 expenses/);
  ok(await alice.from("expenses").insert(Array.from({ length: 2000 }, (_, i) => row(i))));
  assert.match(await errOf(alice.from("expenses").insert(row(2000))), /maximum of 2000 expenses/);
  const token = ok(await alice.from("share_links").insert({ trip_id: tripId, permission: "editable" }).select("token").single()).token;
  assert.match(await errOf(anon.rpc("trip_add_expense", {
    p_token: token, p_description: "Link", p_amount: 1, p_paid_by: a, p_date: "2026-12-12", p_split_among: [a], p_shares: null,
  })), /maximum of 2000 expenses/);
  assert.match(await errOf(anon.rpc("trip_add_person", { p_token: token, p_name: "Late" })), /maximum of 50 people/);
  assert.equal(ok(await alice.from("people").select("id").eq("trip_id", tripId)).length, 50);
  ok(await alice.rpc("trash_trip", { p_trip: tripId }));
  ok(await alice.rpc("purge_trip", { p_trip: tripId }));
});

// ---------- Trash ----------

test("trash: a trashed trip (even locked) disappears everywhere and its links stop working", { skip }, async () => {
  const f = await linkFixture("Trash me");
  ok(await alice.from("expenses").insert({ trip_id: f.tripId, description: "Bus", amount: 10, paid_by: f.p1, expense_date: "2026-12-12", split_among: [f.p1, f.p2] }));
  ok(await alice.from("trips").update({ is_locked: true }).eq("id", f.tripId));
  assert.match(await errOf(bob.rpc("trash_trip", { p_trip: f.tripId })), /only the trip admin/);
  assert.match(await errOf(anon.rpc("trash_trip", { p_trip: f.tripId })), /permission denied/);
  ok(await alice.rpc("trash_trip", { p_trip: f.tripId }));
  assert.match(await errOf(alice.rpc("trash_trip", { p_trip: f.tripId })), /no longer exists/);

  for (const table of ["trips", "people", "expenses", "share_links", "trip_activity"]) {
    const col = table === "trips" ? "id" : "trip_id";
    assert.equal(ok(await alice.from(table).select("id").eq(col, f.tripId)).length, 0, table);
  }
  // The owner can't bring it back or change it by writing to the table directly.
  assert.equal(ok(await alice.from("trips").update({ deleted_at: null }).eq("id", f.tripId).select("id")).length, 0);
  const sneaky = ok(await alice.from("trips").insert({ name: "Sneaky", deleted_at: new Date().toISOString(), deleted_by: f.p1 }).select("*").single());
  assert.deepEqual([sneaky.deleted_at, sneaky.deleted_by], [null, null]);
  ok(await alice.from("trips").delete().eq("id", sneaky.id));
  assert.match(await errOf(anon.rpc("trip_by_token", { p_token: f.link.token })), /invalid or has been revoked/);
  assert.match(await errOf(addViaLink(f.link.token, f)), /invalid or has been revoked/);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.p2, p_to: f.p1, p_amount: 5 })), /Only the trip admin/);

  const list = ok(await alice.rpc("trashed_trips"));
  const t = list.find((x) => x.id === f.tripId);
  assert.equal(t.name, "Trash me");
  assert.equal(t.people_count, 2);
  assert.equal(t.expense_count, 1);
  assert.equal(Date.parse(t.purge_at) - Date.parse(t.deleted_at), 30 * 86400_000);
  assert.ok(list.every((x, i) => i === 0 || x.deleted_at <= list[i - 1].deleted_at), "newest first");
  assert.equal(ok(await bob.rpc("trashed_trips")).filter((x) => x.id === f.tripId).length, 0);
  assert.match(await errOf(bob.rpc("restore_trip", { p_trip: f.tripId })), /no longer in the trash/);
  assert.match(await errOf(bob.rpc("purge_trip", { p_trip: f.tripId })), /not in the trash/);
});

test("trash: restoring brings back the trip, its data, lock and links", { skip }, async () => {
  const f = await linkFixture("Restore me");
  ok(await alice.from("trips").update({ is_locked: true }).eq("id", f.tripId));
  ok(await alice.rpc("trash_trip", { p_trip: f.tripId }));
  ok(await alice.rpc("restore_trip", { p_trip: f.tripId }));
  assert.match(await errOf(alice.rpc("restore_trip", { p_trip: f.tripId })), /no longer in the trash/);
  const t = ok(await alice.from("trips").select("deleted_at,deleted_by,is_locked").eq("id", f.tripId).single());
  assert.deepEqual(t, { deleted_at: null, deleted_by: null, is_locked: true });
  ok(await alice.from("trips").update({ is_locked: false }).eq("id", f.tripId));
  assert.match(await errOf(alice.from("trips").update({ deleted_at: new Date().toISOString() }).eq("id", f.tripId)), /row-level security/);
  assert.equal(ok(await alice.from("people").select("id").eq("trip_id", f.tripId)).length, 2);
  assert.equal(ok(await anon.rpc("trip_by_token", { p_token: f.link.token })).people.length, 2);
  ok(await addViaLink(f.link.token, f, "After restore"));
  assert.equal(ok(await alice.rpc("trashed_trips")).filter((x) => x.id === f.tripId).length, 0);
});

test("trash: delete forever only works for trips in the trash, including locked ones", { skip }, async () => {
  const f = await linkFixture("Purge me");
  assert.match(await errOf(alice.rpc("purge_trip", { p_trip: f.tripId })), /not in the trash/);
  ok(await alice.from("expenses").insert({ trip_id: f.tripId, description: "Bus", amount: 10, paid_by: f.p1, expense_date: "2026-12-12", split_among: [f.p1, f.p2] }));
  ok(await alice.from("trips").update({ is_locked: true }).eq("id", f.tripId));
  ok(await alice.rpc("trash_trip", { p_trip: f.tripId }));
  ok(await alice.rpc("purge_trip", { p_trip: f.tripId }));
  assert.equal(ok(await alice.rpc("trashed_trips")).filter((x) => x.id === f.tripId).length, 0);
  assert.match(await errOf(alice.rpc("restore_trip", { p_trip: f.tripId })), /no longer in the trash/);
  assert.match(await errOf(anon.rpc("trip_by_token", { p_token: f.link.token })), /invalid or has been revoked/);
});

// Needs the service-role key to backdate a trashed trip (optional).
const SERVICE_KEY = process.env.SUPABASE_TEST_SERVICE_KEY;
test("trash: trips trashed more than 30 days ago are deleted for good", { skip: skip || (!SERVICE_KEY && "set SUPABASE_TEST_SERVICE_KEY to run") }, async () => {
  const admin = createClient(URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const [old, recent] = [await linkFixture("Old trash"), await linkFixture("Recent trash")];
  ok(await alice.rpc("trash_trip", { p_trip: old.tripId }));
  ok(await alice.rpc("trash_trip", { p_trip: recent.tripId }));
  const ago = (days) => new Date(Date.now() - days * 86400_000).toISOString();
  ok(await admin.from("trips").update({ deleted_at: ago(31) }).eq("id", old.tripId));
  ok(await admin.from("trips").update({ deleted_at: ago(29) }).eq("id", recent.tripId));
  assert.match(await errOf(alice.rpc("restore_trip", { p_trip: old.tripId })), /no longer in the trash/);
  const ids = ok(await alice.rpc("trashed_trips")).map((x) => x.id);
  assert.ok(ids.includes(recent.tripId));
  assert.ok(!ids.includes(old.tripId));
  assert.equal(ok(await admin.from("trips").select("id").eq("id", old.tripId)).length, 0);
  assert.equal(ok(await admin.from("trip_activity").select("id").eq("trip_id", old.tripId)).length, 0);
  // The hourly link write limit (300) is enforced too.
  ok(await admin.from("link_rate_limits").upsert({
    link_id: recent.other.id, kind: "write", minute_start: new Date().toISOString(), minute_count: 0, hour_start: new Date().toISOString(), hour_count: 300,
  }));
  ok(await alice.rpc("restore_trip", { p_trip: recent.tripId }));
  assert.match(await errOf(addViaLink(recent.other.token, recent)), TOO_MANY_WRITES);
});

// ---------- Activity log ----------

const activity = async (c, tripId) => ok(await c.from("trip_activity").select("*").eq("trip_id", tripId).order("id"));

test("activity: every kind of change is logged with who made it", { skip }, async () => {
  const f = await linkFixture("Activity");
  const ownerToken = f.link.token;
  const dev = ok(await alice.from("people").insert({ trip_id: f.tripId, name: "Dev", family: "Rao" }).select("id").single()).id;
  ok(await alice.from("people").update({ family: "Iyer" }).eq("id", dev));
  ok(await alice.from("people").update({ name: "Dev" }).eq("id", dev)); // no real change: not logged
  const exp = ok(await alice.from("expenses").insert({
    trip_id: f.tripId, description: "Dinner", amount: 90, paid_by: f.p1, expense_date: "2026-12-12", split_among: [f.p1, f.p2, dev], category: "food",
  }).select("id").single()).id;
  ok(await alice.from("expenses").update({
    description: "Dinner out", amount: 100, paid_by: f.p2, expense_date: "2026-12-13", split_among: [f.p1, f.p2], shares: { [f.p1]: 40, [f.p2]: 60 }, category: null,
  }).eq("id", exp));
  ok(await alice.from("expenses").update({ split_among: [f.p2, f.p1], shares: null }).eq("id", exp));
  ok(await alice.from("expenses").update({ description: "Dinner out" }).eq("id", exp)); // unchanged: not logged
  const viaLink = ok(await anon.rpc("trip_add_expense", {
    p_token: ownerToken, p_description: "Cab", p_amount: 20, p_paid_by: f.p1, p_date: "2026-12-12", p_split_among: [f.p1, f.p2], p_shares: null, p_category: "transport",
  }));
  ok(await anon.rpc("trip_update_expense", {
    p_token: ownerToken, p_id: viaLink.id, p_description: "Cab", p_amount: 20, p_paid_by: f.p1, p_date: "2026-12-12", p_split_among: [f.p1, f.p2], p_shares: null,
  }));
  ok(await anon.rpc("trip_add_person", { p_token: ownerToken, p_name: "Guest" }));
  ok(await alice.from("expenses").delete().eq("id", viaLink.id));
  ok(await alice.from("trips").update({ name: "Activity 2" }).eq("id", f.tripId));
  ok(await alice.from("trips").update({ is_locked: true }).eq("id", f.tripId));
  ok(await alice.from("trips").update({ is_locked: false }).eq("id", f.tripId));
  // Dev owes nothing now; Asha owes Ravi 50, the last balance, so paying it locks the trip.
  const pay = ok(await alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.p1, p_to: f.p2, p_amount: 50 }));
  assert.equal(pay.trip.is_locked, true);
  ok(await alice.rpc("trip_unmark_paid", { p_expense: pay.expense.id }));
  const ro = ok(await alice.from("share_links").insert({ trip_id: f.tripId, permission: "readonly" }).select("id").single()).id;
  ok(await alice.from("share_links").update({ permission: "editable" }).eq("id", ro));
  ok(await alice.from("share_links").update({ revoked_at: new Date().toISOString() }).eq("id", ro));
  ok(await alice.from("share_links").update({ revoked_at: null }).eq("id", ro));
  ok(await alice.rpc("trash_trip", { p_trip: f.tripId }));
  ok(await alice.rpc("restore_trip", { p_trip: f.tripId }));

  const rows = await activity(alice, f.tripId);
  const got = rows.map((r) => [r.action, r.actor, r.link_permission, r.details]);
  assert.deepEqual(got, [
    ["person.added", "owner", null, { name: "Asha", family: null }],
    ["person.added", "owner", null, { name: "Ravi", family: null }],
    ["link.created", "owner", null, { permission: "editable" }],
    ["link.created", "owner", null, { permission: "editable" }],
    ["person.added", "owner", null, { name: "Dev", family: "Rao" }],
    ["person.family_changed", "owner", null, { name: "Dev", from: "Rao", to: "Iyer" }],
    ["expense.added", "owner", null, { description: "Dinner", amount: 90, paid_by_name: "Asha", category: "food" }],
    ["expense.edited", "owner", null, { description: "Dinner out", changes: {
      description: ["Dinner", "Dinner out"], amount: [90, 100], paid_by: ["Asha", "Ravi"],
      expense_date: ["2026-12-12", "2026-12-13"], split: ["Asha, Ravi, Dev", "custom amounts"], category: ["food", null],
    } }],
    ["expense.edited", "owner", null, { description: "Dinner out", changes: { split: ["custom amounts", "Ravi, Asha"] } }],
    ["expense.added", "link", "editable", { description: "Cab", amount: 20, paid_by_name: "Asha", category: "transport" }],
    ["expense.edited", "link", "editable", { description: "Cab", changes: { category: ["transport", null] } }],
    ["person.added", "link", "editable", { name: "Guest", family: null }],
    ["expense.deleted", "owner", null, { description: "Cab", amount: 20, paid_by_name: "Asha", category: null }],
    ["trip.renamed", "owner", null, { from: "Activity", to: "Activity 2" }],
    ["trip.locked", "owner", null, { auto: false }],
    ["trip.unlocked", "owner", null, { auto: false }],
    ["payment.marked", "owner", null, { from_name: "Asha", to_name: "Ravi", amount: 50 }],
    ["trip.locked", "owner", null, { auto: true }],
    ["trip.unlocked", "owner", null, { auto: true }],
    ["payment.unmarked", "owner", null, { from_name: "Asha", to_name: "Ravi", amount: 50 }],
    ["link.created", "owner", null, { permission: "readonly" }],
    ["link.permission_changed", "owner", null, { from: "readonly", to: "editable" }],
    ["link.revoked", "owner", null, { permission: "editable" }],
    ["link.restored", "owner", null, { permission: "editable" }],
    ["trip.trashed", "owner", null, {}],
    ["trip.restored", "owner", null, {}],
  ]);
  assert.ok(rows.every((r) => r.created_at && r.trip_id === f.tripId));
  const text = JSON.stringify(rows);
  assert.ok(!text.includes(ownerToken) && !text.includes("@"), "no tokens or emails");

  // Only the owner can read it; nobody can write it.
  assert.equal((await activity(bob, f.tripId)).length, 0);
  assert.match(await errOf(anon.from("trip_activity").select("id")), /permission denied/);
  assert.match(await errOf(alice.from("trip_activity").insert({ trip_id: f.tripId, action: "trip.renamed", actor: "owner" })), /permission denied/);
  assert.match(await errOf(alice.from("trip_activity").update({ action: "x" }).eq("trip_id", f.tripId)), /permission denied/);
  assert.match(await errOf(alice.from("trip_activity").delete().eq("trip_id", f.tripId)), /permission denied/);
  assert.equal((await activity(alice, f.tripId)).length, rows.length);

  // Deleting a trip with history (or a person / undoing deletes) still works.
  ok(await alice.from("trips").delete().eq("id", f.tripId));
});

test("activity: an import writes a single trip.imported event", { skip }, async () => {
  const file = {
    format: "splittripar-trip", schemaVersion: 1, trip: { name: "Imported log" },
    people: [{ key: "p1", name: "A" }, { key: "p2", name: "B" }],
    expenses: [
      { description: "Lunch", amount: 30, date: "2026-12-12", paidBy: "p1", split: { type: "equal", among: ["p1", "p2"] } },
      { description: "Payment", amount: 15, date: "2026-12-12", paidBy: "p2", kind: "settlement", split: { type: "equal", among: ["p1"] } },
    ],
  };
  const id = ok(await bob.rpc("import_trip", { p_data: file }));
  const rows = await activity(bob, id);
  assert.deepEqual(rows.map((r) => [r.action, r.actor, r.details]), [["trip.imported", "owner", { people: 2, expenses: 2 }]]);
  // Logging is back on for later changes in other requests.
  ok(await bob.from("trips").update({ name: "Imported log 2" }).eq("id", id));
  assert.deepEqual((await activity(bob, id)).map((r) => r.action), ["trip.imported", "trip.renamed"]);
  ok(await bob.rpc("trash_trip", { p_trip: id }));
  ok(await bob.rpc("purge_trip", { p_trip: id }));
});

// ---------- Categories ----------

test("categories: valid ones are stored, invalid ones and payment categories are rejected", { skip }, async () => {
  const f = await linkFixture("Categories");
  const base = { trip_id: f.tripId, description: "x", amount: 10, paid_by: f.p1, expense_date: "2026-12-12", split_among: [f.p1, f.p2] };
  for (const category of ["food", "stay", "transport", "activities", "shopping", "groceries", "other", null]) {
    assert.equal(ok(await alice.from("expenses").insert({ ...base, category }).select("category").single()).category, category);
  }
  assert.equal(ok(await alice.from("expenses").insert(base).select("category").single()).category, null);
  assert.match(await errOf(alice.from("expenses").insert({ ...base, category: "fuel" })), /Invalid category/);
  assert.match(await errOf(alice.from("expenses").insert({ ...base, kind: "settlement", split_among: [f.p2], category: "food" })), /Payments have no category/);
  const pay = ok(await alice.from("expenses").insert({ ...base, kind: "settlement", split_among: [f.p2] }).select("*").single());
  assert.equal(pay.category, null);
  assert.match(await errOf(alice.from("expenses").update({ category: "food" }).eq("id", pay.id)), /Payments have no category/);
});

test("categories: share links can set, change and clear a category, and see it", { skip }, async () => {
  const f = await linkFixture("Link categories");
  const args = { p_token: f.link.token, p_description: "Hotel", p_amount: 100, p_paid_by: f.p1, p_date: "2026-12-12", p_split_among: [f.p1, f.p2], p_shares: null };
  const row = ok(await anon.rpc("trip_add_expense", { ...args, p_category: "stay" }));
  assert.equal(row.category, "stay");
  assert.equal(ok(await anon.rpc("trip_add_expense", args)).category, null);
  assert.match(await errOf(anon.rpc("trip_add_expense", { ...args, p_category: "bogus" })), /Invalid category/);
  const upd = { ...args, p_id: row.id };
  delete upd.p_category;
  assert.equal(ok(await anon.rpc("trip_update_expense", { ...upd, p_category: "food" })).category, "food");
  const view = ok(await anon.rpc("trip_by_token", { p_token: f.link.token }));
  assert.equal(view.expenses.find((e) => e.id === row.id).category, "food");
  assert.ok(view.expenses.every((e) => "category" in e));
  assert.equal(ok(await anon.rpc("trip_update_expense", upd)).category, null); // omitted = cleared
  assert.equal(ok(await alice.from("expenses").select("category").eq("id", row.id).single()).category, null);
});

test("categories: import keeps categories and rejects invalid ones", { skip }, async () => {
  const file = {
    format: "splittripar-trip", schemaVersion: 1, trip: { name: "Imported categories" },
    people: [{ key: "p1", name: "A" }, { key: "p2", name: "B" }],
    expenses: [
      { description: "Lunch", amount: 30, date: "2026-12-12", paidBy: "p1", split: { type: "equal", among: ["p1", "p2"] }, category: "food" },
      { description: "Misc", amount: 10, date: "2026-12-12", paidBy: "p1", split: { type: "equal", among: ["p1", "p2"] }, category: null },
      { description: "Old", amount: 10, date: "2026-12-12", paidBy: "p1", split: { type: "equal", among: ["p1", "p2"] } },
      { description: "Payment", amount: 5, date: "2026-12-12", paidBy: "p2", kind: "settlement", split: { type: "equal", among: ["p1"] }, category: "food" },
    ],
  };
  const id = ok(await bob.rpc("import_trip", { p_data: file }));
  const rows = ok(await bob.from("expenses").select("description,category").eq("trip_id", id).order("description"));
  assert.deepEqual(rows.map((r) => [r.description, r.category]), [["Lunch", "food"], ["Misc", null], ["Old", null], ["Payment", null]]);
  const bad = structuredClone(file);
  bad.expenses[1].category = "fuel";
  assert.match(await errOf(bob.rpc("import_trip", { p_data: bad })), /Expense #2: invalid category/);
  bad.expenses[1].category = 3;
  assert.match(await errOf(bob.rpc("import_trip", { p_data: bad })), /Expense #2: invalid category/);
});

// ---------- UPI IDs ----------

test("upi: owner saves, normalizes, validates and clears a UPI ID; it's logged and shown on links", { skip }, async () => {
  const f = await lockFixture();
  const set = (upi) => alice.from("people").update({ upi_id: upi }).eq("id", f.p2).select("upi_id").single();
  assert.equal(ok(await set("  Ravi.K@OKAXIS ")).upi_id, "ravi.k@okaxis");
  for (const bad of ["ravi", "@okaxis", "ravi@", "r a@okaxis", `${"a".repeat(95)}@okaxis`]) {
    assert.match(await errOf(set(bad)), /valid UPI ID/, bad);
  }
  assert.equal(ok(await alice.from("people").select("upi_id").eq("id", f.p2).single()).upi_id, "ravi.k@okaxis");
  const view = ok(await anon.rpc("trip_by_token", { p_token: f.readonly.token }));
  assert.equal(view.people.find((p) => p.id === f.p2).upi_id, "ravi.k@okaxis");
  assert.equal(view.people.find((p) => p.id === f.p1).upi_id, null);
  assert.equal(ok(await set("")).upi_id, null);
  const log = ok(await alice.from("trip_activity").select("action,details").eq("trip_id", f.tripId).eq("action", "person.upi_changed").order("id"));
  assert.deepEqual(log.map((r) => [r.details.from, r.details.to]), [[null, "ravi.k@okaxis"], ["ravi.k@okaxis", null]]);
  // Other users can't set it.
  assert.equal(ok(await bob.from("people").update({ upi_id: "bob@ybl" }).eq("id", f.p2).select("id")).length, 0);
});

test("upi: editable links add a missing UPI ID only; readonly, locked and other trips are refused", { skip }, async () => {
  const f = await lockFixture();
  const viaLink = (token, person, upi) => anon.rpc("trip_set_upi", { p_token: token, p_person: person, p_upi: upi });
  assert.match(await errOf(viaLink(f.readonly.token, f.p1, "asha@ybl")), READONLY);
  assert.match(await errOf(viaLink(f.editable.token, f.p1, "asha")), /valid UPI ID/);
  assert.match(await errOf(viaLink(f.editable.token, f.p1, "  ")), /Enter a UPI ID/);
  const r = ok(await viaLink(f.editable.token, f.p1, "Asha@YBL"));
  assert.equal(r.upi_id, "asha@ybl");
  assert.match(await errOf(viaLink(f.editable.token, f.p1, "thief@ybl")), /Only the trip owner/);
  assert.equal(ok(await alice.from("people").select("upi_id").eq("id", f.p1).single()).upi_id, "asha@ybl");
  assert.match(await errOf(viaLink(f.editable.token, people[0].id, "x1@ybl")), /no longer part of this trip/);
  assert.equal(ok(await alice.from("people").select("upi_id").eq("id", people[0].id).single()).upi_id, null);
  const [act] = ok(await alice.from("trip_activity").select("actor").eq("trip_id", f.tripId).eq("action", "person.upi_changed"));
  assert.equal(act.actor, "link");
  ok(await alice.from("trips").update({ is_locked: true }).eq("id", f.tripId));
  assert.match(await errOf(viaLink(f.editable.token, f.p2, "ravi@ybl")), LOCKED);
  assert.match(await errOf(alice.from("people").update({ upi_id: "ravi@ybl" }).eq("id", f.p2)), LOCKED);
});

// ---------- My people (contacts) ----------

const contactsOf = async (c) => ok(await c.from("contacts").select("id,name,family,upi_id").order("name"));
const byName = (rows, name) => rows.find((r) => r.name === name);

test("my people: private to each user, normalized, unique by name", { skip }, async () => {
  const [carol, dave] = await Promise.all([signUp(), signUp()]);
  const asha = ok(await carol.from("contacts").insert({ name: "  Asha   K ", family: " Iyer  family ", upi_id: " Asha@YBL " }).select("*").single());
  assert.deepEqual([asha.name, asha.family, asha.upi_id], ["Asha K", "Iyer family", "asha@ybl"]);
  assert.match(await errOf(carol.from("contacts").insert({ name: "asha k" })), /duplicate key/);
  assert.match(await errOf(carol.from("contacts").insert({ name: "Ravi", upi_id: "ravi" })), /valid UPI ID/);
  assert.match(await errOf(carol.from("contacts").insert({ name: "   " })), /1 to 40/);
  // Others can't see, change, delete or plant rows in someone's list; anonymous users get nothing.
  assert.equal((await contactsOf(dave)).length, 0);
  assert.equal(ok(await dave.from("contacts").update({ name: "Hacked" }).eq("id", asha.id).select("id")).length, 0);
  ok(await dave.from("contacts").delete().eq("id", asha.id));
  const { data: { user: carolUser } } = await carol.auth.getUser();
  assert.match(await errOf(dave.from("contacts").insert({ name: "Planted", owner_id: carolUser.id })), /row-level security/);
  assert.ok((await anon.from("contacts").select("id")).error || !(await anon.from("contacts").select("id")).data.length);
  assert.deepEqual((await contactsOf(carol)).map((r) => r.name), ["Asha K"]);
  // Editing doesn't need the name to change; removing works.
  ok(await carol.from("contacts").update({ family: null }).eq("id", asha.id));
  ok(await carol.from("contacts").delete().eq("id", asha.id));
  assert.equal((await contactsOf(carol)).length, 0);
});

test("my people: the owner's trip people are saved automatically; share-link additions aren't", { skip }, async () => {
  const carol = await signUp();
  const t1 = ok(await carol.from("trips").insert({ name: "Ooty" }).select("id").single()).id;
  const [ravi] = ok(await carol.from("people").insert([{ trip_id: t1, name: "Ravi", family: "Kumar", upi_id: "ravi@ybl" }, { trip_id: t1, name: "Meera" }]).select("id"));
  let list = await contactsOf(carol);
  assert.deepEqual(list.map((r) => [r.name, r.family, r.upi_id]), [["Meera", null, null], ["Ravi", "Kumar", "ravi@ybl"]]);
  // A newer family or UPI ID replaces the saved one; an empty one never clears it.
  const t2 = ok(await carol.from("trips").insert({ name: "Coorg" }).select("id").single()).id;
  ok(await carol.from("people").insert({ trip_id: t2, name: " ravi ", family: "Sharma" }));
  ok(await carol.from("people").update({ upi_id: "ravi.new@okaxis" }).eq("id", ravi.id));
  ok(await carol.from("people").update({ family: null, upi_id: null }).eq("id", ravi.id));
  list = await contactsOf(carol);
  assert.equal(list.length, 2);
  assert.deepEqual([byName(list, "Ravi").family, byName(list, "Ravi").upi_id], ["Sharma", "ravi.new@okaxis"]);
  // Someone removed from My people comes back only if added to a trip again.
  ok(await carol.from("contacts").delete().eq("name", "Meera"));
  assert.equal(byName(await contactsOf(carol), "Meera"), undefined);
  // People added through a share link (editable) aren't saved.
  const link = ok(await carol.from("share_links").insert({ trip_id: t1, permission: "editable" }).select("token").single());
  ok(await anon.rpc("trip_add_person", { p_token: link.token, p_name: "Stranger", p_family: null }));
  assert.equal(byName(await contactsOf(carol), "Stranger"), undefined);
  // An imported trip adds new people but only fills in missing details of saved ones.
  const file = JSON.parse(JSON.stringify(buildTripExport({
    trip: { name: "Imported" }, expenses: [],
    people: [{ id: "a", name: "Ravi", family: "Other" }, { id: "b", name: "Newbie", family: "Fresh" }],
  })));
  ok(await carol.rpc("import_trip", { p_data: file }));
  list = await contactsOf(carol);
  assert.equal(byName(list, "Ravi").family, "Sharma");
  assert.equal(byName(list, "Newbie").family, "Fresh");
  // Another user's trips never touch Carol's list.
  const dave = await signUp();
  const t3 = ok(await dave.from("trips").insert({ name: "Dave's" }).select("id").single()).id;
  ok(await dave.from("people").insert({ trip_id: t3, name: "DaveOnly" }));
  assert.equal(byName(await contactsOf(carol), "DaveOnly"), undefined);
  assert.deepEqual((await contactsOf(dave)).map((r) => r.name), ["DaveOnly"]);
});

test("my people: adding several people to a trip is all or none", { skip }, async () => {
  const carol = await signUp();
  const tripId = ok(await carol.from("trips").insert({ name: "Bulk" }).select("id").single()).id;
  ok(await carol.from("people").insert({ trip_id: tripId, name: "Asha" }));
  // One name already on the trip: nobody is added.
  assert.match(await errOf(carol.from("people").insert(["Bala", "asha"].map((name) => ({ trip_id: tripId, name })))), /duplicate key/);
  // Over the 50-person limit: nobody is added.
  const many = Array.from({ length: 50 }, (_, i) => ({ trip_id: tripId, name: `P${i}` }));
  assert.match(await errOf(carol.from("people").insert(many)), /maximum of 50 people/);
  assert.equal(ok(await carol.from("people").select("id").eq("trip_id", tripId)).length, 1);
  // A valid batch keeps family and UPI ID, and can be removed again in one go (the bulk Undo).
  const added = ok(await carol.from("people").insert([
    { trip_id: tripId, name: "Bala", family: "Iyer", upi_id: "bala@ybl" }, { trip_id: tripId, name: "Chitra", family: "Iyer" },
  ]).select("id,family,upi_id"));
  assert.deepEqual(added.map((p) => [p.family, p.upi_id]), [["Iyer", "bala@ybl"], ["Iyer", null]]);
  ok(await carol.from("people").delete().eq("trip_id", tripId).in("id", added.map((p) => p.id)));
  assert.equal(ok(await carol.from("people").select("id").eq("trip_id", tripId)).length, 1);
});

test("description: trimmed, empty becomes null, capped, logged, shown on share links and imported", { skip }, async () => {
  const c = await signUp();
  const trip = ok(await c.from("trips").insert({ name: "Desc Trip", description: "  Ooty, 3 days  " }).select("id,description").single());
  assert.equal(trip.description, "Ooty, 3 days");
  assert.equal(ok(await c.from("trips").update({ description: "   " }).eq("id", trip.id).select("description").single()).description, null);
  assert.match(await errOf(c.from("trips").update({ description: "x".repeat(501) }).eq("id", trip.id)), /500/);
  ok(await c.from("trips").update({ description: "Back to Ooty" }).eq("id", trip.id).select("id"));
  const acts = ok(await c.from("trip_activity").select("action,details").eq("trip_id", trip.id).eq("action", "trip.description_changed").order("created_at"));
  assert.deepEqual(acts.map((a) => a.details.to), ["Ooty, 3 days", null, "Back to Ooty"].slice(1));
  const link = ok(await c.from("share_links").insert({ trip_id: trip.id, permission: "readonly" }).select("token").single());
  const view = ok(await anon.rpc("trip_by_token", { p_token: link.token }));
  assert.equal(view.trip.description, "Back to Ooty");
  const id = ok(await c.rpc("import_trip", { p_data: { format: "splittripar-trip", schemaVersion: 1, trip: { name: "Imp", description: " Hi " }, people: [], expenses: [] } }));
  assert.equal(ok(await c.from("trips").select("description").eq("id", id).single()).description, "Hi");
  assert.match(await errOf(c.rpc("import_trip", { p_data: { format: "splittripar-trip", schemaVersion: 1, trip: { name: "Imp", description: 7 }, people: [], expenses: [] } })), /description/);
});

test("notes: owner and editable links set, change and clear notes; logged, exported and imported", { skip }, async () => {
  const c = await signUp();
  const tripId = ok(await c.from("trips").insert({ name: "Notes Trip" }).select("id").single()).id;
  const [p1, p2] = ok(await c.from("people").insert(["A", "B"].map((name) => ({ trip_id: tripId, name }))).select("id"));
  const base = { trip_id: tripId, description: "Hotel", amount: 10, paid_by: p1.id, expense_date: "2026-12-01", split_among: [p1.id, p2.id] };
  const e = ok(await c.from("expenses").insert({ ...base, notes: "  Room 204 \n2 nights  " }).select("*").single());
  assert.equal(e.notes, "Room 204 \n2 nights");
  assert.equal(ok(await c.from("expenses").insert({ ...base, notes: "  " }).select("notes").single()).notes, null);
  assert.match(await errOf(c.from("expenses").insert({ ...base, notes: "x".repeat(501) })), /500/);

  const link = ok(await c.from("share_links").insert({ trip_id: tripId, permission: "editable" }).select("token").single()).token;
  const args = { p_token: link, p_description: "Cab", p_amount: 5, p_paid_by: p2.id, p_date: "2026-12-02", p_split_among: [p1.id], p_shares: null };
  const viaLink = ok(await anon.rpc("trip_add_expense", { ...args, p_extra: { notes: "Airport" } }));
  assert.equal(viaLink.notes, "Airport");
  // Older clients don't send p_extra: adding works, editing keeps the notes.
  assert.equal(ok(await anon.rpc("trip_add_expense", args)).notes, null);
  const upd = { p_token: link, p_id: viaLink.id, p_description: "Cab 2", p_amount: 5, p_paid_by: p2.id, p_date: "2026-12-02", p_split_among: [p1.id], p_shares: null };
  assert.equal(ok(await anon.rpc("trip_update_expense", upd)).notes, "Airport");
  assert.equal(ok(await anon.rpc("trip_update_expense", { ...upd, p_extra: { notes: "Return" } })).notes, "Return");
  assert.equal(ok(await anon.rpc("trip_update_expense", { ...upd, p_extra: {} })).notes, null);
  assert.match(await errOf(anon.rpc("trip_update_expense", { ...upd, p_extra: { notes: 5 } })), /text/);
  const view = ok(await anon.rpc("trip_by_token", { p_token: link }));
  assert.equal(view.expenses.find((x) => x.id === e.id).notes, "Room 204 \n2 nights");

  ok(await c.from("expenses").update({ notes: "Room 205" }).eq("id", e.id).select("id"));
  const edit = ok(await c.from("trip_activity").select("details").eq("trip_id", tripId).eq("action", "expense.edited").order("created_at", { ascending: false }).limit(1).single());
  assert.deepEqual(edit.details.changes.notes, ["Room 204 \n2 nights", "Room 205"]);

  const file = buildTripExport(await loadTrip(c, tripId));
  assert.equal(file.expenses.find((x) => x.description === "Hotel" && x.notes)?.notes, "Room 205");
  const copy = ok(await c.rpc("import_trip", { p_data: file }));
  const notes = ok(await c.from("expenses").select("notes").eq("trip_id", copy)).map((x) => x.notes).filter(Boolean).sort();
  assert.deepEqual(notes, ["Room 205"]);
});

test("split modes: shares and percentages are stored with their amounts and checked by the server", { skip }, async () => {
  const c = await signUp();
  const tripId = ok(await c.from("trips").insert({ name: "Split Trip" }).select("id").single()).id;
  const [a, b, d] = ok(await c.from("people").insert(["A", "B", "D"].map((name) => ({ trip_id: tripId, name }))).select("id")).map((p) => p.id);
  const base = { trip_id: tripId, description: "Villa", amount: 100, paid_by: a, expense_date: "2026-12-01", split_among: [a, b, d] };
  const sharesRow = ok(await c.from("expenses").insert({
    ...base, shares: { [a]: 50, [b]: 25, [d]: 25 }, split_mode: "shares", split_weights: { [a]: 2, [b]: 1, [d]: 1 },
  }).select("*").single());
  assert.equal(sharesRow.split_mode, "shares");
  const pct = ok(await c.from("expenses").insert({
    ...base, shares: { [a]: 33.34, [b]: 33.33, [d]: 33.33 }, split_mode: "percent", split_weights: { [a]: 33.34, [b]: 33.33, [d]: 33.33 },
  }).select("*").single());
  assert.equal(pct.split_mode, "percent");
  // Equal and exact splits: the mode follows shares, weights are dropped.
  assert.equal(ok(await c.from("expenses").insert({ ...base, split_mode: "shares", split_weights: { [a]: 1 } }).select("*").single()).split_mode, "equal");
  assert.equal(ok(await c.from("expenses").insert({ ...base, shares: { [a]: 60, [b]: 20, [d]: 20 } }).select("*").single()).split_mode, "exact");

  const bad = (over) => errOf(c.from("expenses").insert({ ...base, shares: { [a]: 50, [b]: 25, [d]: 25 }, split_mode: "shares", split_weights: { [a]: 2, [b]: 1, [d]: 1 }, ...over }));
  assert.match(await bad({ split_weights: null }), /Missing split weights/);
  assert.match(await bad({ split_weights: { [a]: 2, [b]: 1 } }), /Invalid split weights/);
  assert.match(await bad({ split_weights: { [a]: 2, [b]: 1, [d]: 0 } }), /Invalid split weights/);
  assert.match(await bad({ split_weights: { [a]: 2, [b]: 1, [d]: "1" } }), /Invalid split weights/);
  assert.match(await bad({ split_weights: { [a]: 1, [b]: 1, [d]: 1 } }), /don't match/);
  assert.match(await bad({ split_mode: "percent", split_weights: { [a]: 50, [b]: 25, [d]: 24 } }), /add up to 100/);
  assert.match(await bad({ split_mode: "thirds" }), /check constraint|split_mode/);

  // Share links send the mode in p_extra; older link clients that don't are read as exact amounts.
  const token = ok(await c.from("share_links").insert({ trip_id: tripId, permission: "editable" }).select("token").single()).token;
  const args = { p_token: token, p_description: "Boat", p_amount: 90, p_paid_by: b, p_date: "2026-12-02", p_split_among: [a, b], p_shares: { [a]: 60, [b]: 30 } };
  const viaLink = ok(await anon.rpc("trip_add_expense", { ...args, p_extra: { split_mode: "shares", split_weights: { [a]: 2, [b]: 1 } } }));
  assert.deepEqual([viaLink.split_mode, viaLink.split_weights], ["shares", { [a]: 2, [b]: 1 }]);
  const upd = { ...args, p_id: viaLink.id };
  delete upd.p_description;
  upd.p_description = "Boat ride";
  const old = ok(await anon.rpc("trip_update_expense", upd));
  assert.deepEqual([old.split_mode, old.split_weights], ["exact", null]);
  assert.match(await errOf(anon.rpc("trip_update_expense", { ...upd, p_extra: { split_mode: "percent", split_weights: { [a]: 50, [b]: 50 } } })), /don't match/);

  const acts = ok(await c.from("trip_activity").select("details").eq("trip_id", tripId).eq("action", "expense.edited"));
  assert.deepEqual(acts.at(-1).details.changes.split, ["by shares", "custom amounts"]);

  // Trip files keep the mode and weights.
  const file = buildTripExport(await loadTrip(c, tripId));
  const copy = ok(await c.rpc("import_trip", { p_data: file }));
  const rows = ok(await c.from("expenses").select("split_mode,split_weights").eq("trip_id", copy));
  assert.deepEqual(rows.map((r) => r.split_mode).sort(), ["equal", "exact", "exact", "percent", "shares"]);
  assert.deepEqual(Object.values(rows.find((r) => r.split_mode === "shares").split_weights).sort(), [1, 1, 2]);
});

test("currency: trips have a currency; expenses paid in another one keep the original amount and rate", { skip }, async () => {
  const c = await signUp();
  const tripId = ok(await c.from("trips").insert({ name: "Paris", currency: "EUR" }).select("id,currency").single()).id;
  assert.match(await errOf(c.from("trips").insert({ name: "Bad", currency: "eur" })), /check constraint|currency/);
  const [a, b] = ok(await c.from("people").insert(["A", "B"].map((name) => ({ trip_id: tripId, name }))).select("id")).map((p) => p.id);
  const base = { trip_id: tripId, description: "Museum", paid_by: a, expense_date: "2026-12-01", split_among: [a, b] };
  const row = ok(await c.from("expenses").insert({ ...base, amount: 92.5, original_amount: 100, original_currency: "usd", conversion_rate: 0.925 }).select("*").single());
  assert.deepEqual([Number(row.original_amount), row.original_currency, Number(row.conversion_rate)], [100, "USD", 0.925]);

  const bad = (over) => errOf(c.from("expenses").insert({ ...base, amount: 92.5, original_amount: 100, original_currency: "USD", conversion_rate: 0.925, ...over }));
  assert.match(await bad({ amount: 95 }), /rate/i);
  assert.match(await bad({ conversion_rate: null }), /original/i);
  assert.match(await bad({ original_currency: "EUR", amount: 100, conversion_rate: 1 }), /currency/i);
  // Exact amounts typed in the original currency are kept as weights and must add up to it.
  const exact = { shares: { [a]: 69.38, [b]: 23.12 }, split_mode: "exact" };
  ok(await c.from("expenses").insert({ ...base, amount: 92.5, original_amount: 100, original_currency: "USD", conversion_rate: 0.925, ...exact, split_weights: { [a]: 75, [b]: 25 } }).select("id").single());
  assert.match(await bad({ ...exact, split_weights: { [a]: 70, [b]: 25 } }), /Invalid split weights/);

  // The currency can't change once there are expenses.
  assert.match(await errOf(c.from("trips").update({ currency: "INR" }).eq("id", tripId)), /before any expenses/);
  const empty = ok(await c.from("trips").insert({ name: "Empty" }).select("id,currency").single());
  assert.equal(empty.currency, "INR");
  ok(await c.from("trips").update({ currency: "GBP" }).eq("id", empty.id));
  const act = ok(await c.from("trip_activity").select("details").eq("trip_id", empty.id).eq("action", "trip.currency_changed"));
  assert.equal(act.length, 1);

  // Share links: the view includes the currency; p_extra carries the original amount.
  const token = ok(await c.from("share_links").insert({ trip_id: tripId, permission: "editable" }).select("token").single()).token;
  const view = ok(await anon.rpc("trip_by_token", { p_token: token }));
  assert.equal(view.trip.currency, "EUR");
  const args = { p_token: token, p_description: "Taxi", p_amount: 46.25, p_paid_by: b, p_date: "2026-12-02", p_split_among: [a, b], p_shares: null };
  const viaLink = ok(await anon.rpc("trip_add_expense", { ...args, p_extra: { original_amount: 50, original_currency: "USD", conversion_rate: 0.925 } }));
  assert.equal(viaLink.original_currency, "USD");
  const upd = { ...args, p_id: viaLink.id };
  delete upd.p_description;
  upd.p_description = "Taxi ride";
  // An older link client (no p_extra) keeps the original when the amount is unchanged, and drops it when it changes.
  assert.equal(ok(await anon.rpc("trip_update_expense", upd)).original_currency, "USD");
  assert.equal(ok(await anon.rpc("trip_update_expense", { ...upd, p_amount: 40 })).original_currency, null);

  // A payment is always in the trip's currency.
  assert.match(await bad({ kind: "settlement", split_among: [b] }), /payment|settlement|original/i);

  // Trip files keep the currency and original amounts.
  const file = buildTripExport(await loadTrip(c, tripId));
  assert.equal(file.trip.currency, "EUR");
  assert.equal(parseTripFile(JSON.stringify(file)).preview.currency, "EUR");
  const copy = ok(await c.rpc("import_trip", { p_data: file }));
  assert.equal(ok(await c.from("trips").select("currency").eq("id", copy).single()).currency, "EUR");
  const rows = ok(await c.from("expenses").select("original_amount,original_currency,split_weights").eq("trip_id", copy).not("original_currency", "is", null));
  assert.equal(rows.length, 2);
  assert.ok(rows.some((r) => r.split_weights && Number(Object.values(r.split_weights).sort()[0]) === 25));
});

test("favourites: only the owner can star a trip, even a locked one; not logged or shown on links", { skip }, async () => {
  const c = await signUp();
  const other = await signUp();
  const trip = ok(await c.from("trips").insert({ name: "Star Trip" }).select("id,is_favorite").single());
  assert.equal(trip.is_favorite, false);
  ok(await c.from("trips").update({ is_locked: true }).eq("id", trip.id).select("id"));
  const before = (await activity(c, trip.id)).length;
  assert.equal(ok(await c.from("trips").update({ is_favorite: true }).eq("id", trip.id).select("is_favorite").single()).is_favorite, true);
  assert.equal((await activity(c, trip.id)).length, before);
  assert.deepEqual(ok(await other.from("trips").update({ is_favorite: false }).eq("id", trip.id).select("id")), []);
  const link = ok(await c.from("share_links").insert({ trip_id: trip.id, permission: "editable" }).select("token").single());
  const view = ok(await anon.rpc("trip_by_token", { p_token: link.token }));
  assert.equal("is_favorite" in view.trip, false);
  assert.equal(ok(await c.from("trips").select("is_favorite").eq("id", trip.id).single()).is_favorite, true);
});

test("attachments: owner and Editable links add, any viewer reads, owner removes with undo; follows the lock and the expense", { skip }, async () => {
  const c = await signUp();
  const other = await signUp();
  const tripId = ok(await c.from("trips").insert({ name: "Receipts" }).select("id").single()).id;
  const [a, b] = ok(await c.from("people").insert(["A", "B"].map((name) => ({ trip_id: tripId, name }))).select("id")).map((p) => p.id);
  const exp = ok(await c.from("expenses").insert({ trip_id: tripId, description: "Dinner", amount: 50, paid_by: a, expense_date: "2026-12-01", split_among: [a, b] }).select("id").single());
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40, 1)]).toString("base64");
  const pdf = Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64");
  const link = async (permission) => ok(await c.from("share_links").insert({ trip_id: tripId, permission }).select("token").single()).token;
  const [edit, view] = [await link("editable"), await link("readonly")];
  const add = (cl, extra = {}) => cl.rpc("expense_file_add", { p_expense: exp.id, p_name: "bill.png", p_mime: "image/png", p_data: png, ...extra });

  const f1 = ok(await add(c));
  assert.equal(f1.size, 48);
  assert.equal("data" in f1, false);
  const f2 = ok(await add(anon, { p_token: edit, p_name: "a/b\u0001.pdf", p_mime: "application/pdf", p_data: pdf }));
  assert.equal(f2.name, "a b .pdf");
  assert.match(await errOf(add(anon, { p_token: view })), /readonly access/);
  assert.match(await errOf(add(other)), /not found/i);
  assert.match(await errOf(add(c, { p_mime: "image/gif" })), /Only photos/);
  assert.match(await errOf(add(c, { p_mime: "image/jpeg" })), /valid image/);
  assert.match(await errOf(add(c, { p_mime: "application/pdf" })), /valid PDF/);
  const big = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(2 * 1024 * 1024)]).toString("base64");
  assert.match(await errOf(add(c, { p_data: big })), /too large/);

  // Any viewer reads; outsiders and other trips' links don't.
  const other2 = ok(await other.from("trips").insert({ name: "Other" }).select("id").single()).id;
  const otherLink = ok(await other.from("share_links").insert({ trip_id: other2, permission: "editable" }).select("token").single()).token;
  assert.equal(ok(await anon.rpc("expense_file_get", { p_file: f1.id, p_token: view })).data, png);
  assert.match(await errOf(anon.rpc("expense_file_get", { p_file: f1.id, p_token: otherLink })), /isn't part/);
  assert.match(await errOf(other.rpc("expense_file_get", { p_file: f1.id })), /not found/i);
  assert.match(await errOf(anon.rpc("expense_file_get", { p_file: f1.id })), /not found/i);
  assert.equal(ok(await anon.rpc("trip_files", { p_token: view })).length, 2);
  assert.equal(ok(await c.rpc("trip_files", { p_trip: tripId })).length, 2);
  assert.match(await errOf(anon.from("expense_files").select("id")), /permission denied/);

  // Only the owner removes; undo brings it back.
  assert.match(await errOf(other.rpc("expense_file_set_removed", { p_file: f1.id, p_remove: true })), /not found/i);
  ok(await c.rpc("expense_file_set_removed", { p_file: f1.id, p_remove: true }));
  assert.equal(ok(await c.rpc("trip_files", { p_trip: tripId })).length, 1);
  assert.match(await errOf(anon.rpc("expense_file_get", { p_file: f1.id, p_token: view })), /no longer exists/);
  ok(await c.rpc("expense_file_set_removed", { p_file: f1.id, p_remove: false }));
  assert.equal(ok(await c.rpc("trip_files", { p_trip: tripId })).length, 2);

  // At most 5 per expense.
  const extra = [];
  for (let i = 0; i < 3; i++) extra.push(ok(await add(c)));
  assert.match(await errOf(add(c)), /at most 5/);

  // Deleting the expense hides its files; putting it back (Undo) restores them.
  // A file removed earlier can't come back while its expense is gone.
  ok(await c.rpc("expense_file_set_removed", { p_file: extra[0].id, p_remove: true }));
  const row = ok(await c.from("expenses").select("*").eq("id", exp.id).single());
  ok(await c.from("expenses").delete().eq("id", exp.id).select("id"));
  assert.equal(ok(await c.rpc("trip_files", { p_trip: tripId })).length, 0);
  assert.match(await errOf(c.rpc("expense_file_set_removed", { p_file: f1.id, p_remove: false })), /no longer be restored/);
  assert.match(await errOf(c.rpc("expense_file_set_removed", { p_file: extra[0].id, p_remove: false })), /no longer be restored/);
  ok(await c.from("expenses").insert(row).select("id"));
  assert.equal(ok(await c.rpc("trip_files", { p_trip: tripId })).length, 4);
  ok(await c.rpc("expense_file_set_removed", { p_file: extra[0].id, p_remove: false }));
  assert.equal(ok(await c.rpc("trip_files", { p_trip: tripId })).length, 5);

  // Locked trips can't change files but can still show them.
  ok(await c.from("trips").update({ is_locked: true }).eq("id", tripId).select("id"));
  assert.match(await errOf(add(c)), /locked/);
  assert.match(await errOf(c.rpc("expense_file_set_removed", { p_file: f1.id, p_remove: true })), /locked/);
  assert.equal(ok(await anon.rpc("expense_file_get", { p_file: f2.id, p_token: view })).name, "a b .pdf");

  const acts = (await activity(c, tripId)).filter((x) => x.action.startsWith("file."));
  assert.deepEqual([...new Set(acts.map((x) => x.action))].sort(), ["file.added", "file.removed", "file.restored"]);
  const viaLink = acts.find((x) => x.details.name === "a b .pdf");
  assert.equal(viaLink.actor, "link");
  assert.equal(viaLink.details.description, "Dinner");
});

test("default split: owner sets shares or percentages for new expenses; validated, locked with the trip, shown on links", { skip }, async () => {
  const c = await signUp();
  const tripId = ok(await c.from("trips").insert({ name: "Families", default_split: { mode: "shares", weights: {} } }).select("id,default_split").single());
  assert.equal(tripId.default_split, null);
  const id = tripId.id;
  const [a, b, x] = ok(await c.from("people").insert(["A", "B", "C"].map((name) => ({ trip_id: id, name }))).select("id")).map((p) => p.id);
  const set = (default_split) => c.from("trips").update({ default_split }).eq("id", id).select("default_split").single();
  assert.deepEqual(ok(await set({ mode: "percent", weights: { [a]: 60, [b]: 40, [x]: 0 }, junk: 1 })).default_split, { mode: "percent", weights: { [a]: 60, [b]: 40, [x]: 0 } });
  assert.match(await errOf(set({ mode: "percent", weights: { [a]: 60, [b]: 30 } })), /add up to 100% \(now 90%\)/);
  assert.match(await errOf(set({ mode: "equal", weights: {} })), /shares or by percentages/);
  assert.match(await errOf(set({ mode: "shares", weights: { [a]: 0 } })), /at least one/);
  assert.match(await errOf(set({ mode: "shares", weights: { [a]: -1 } })), /from 0 to/);
  assert.match(await errOf(set({ mode: "shares", weights: { [a]: 1.555 } })), /2 decimals/);
  assert.match(await errOf(set({ mode: "shares", weights: { [a]: "2" } })), /numbers/);
  assert.match(await errOf(set({ mode: "shares", weights: { [crypto.randomUUID()]: 2 } })), /isn't on this trip/);
  assert.match(await errOf(set({ mode: "shares", weights: { "not-a-uuid": 2 } })), /isn't on this trip/);
  ok(await set({ mode: "shares", weights: { [a]: 2, [b]: 3, [x]: 1.5 } }));

  const link = ok(await c.from("share_links").insert({ trip_id: id, permission: "readonly" }).select("token").single()).token;
  assert.equal(ok(await anon.rpc("trip_by_token", { p_token: link })).trip.default_split.weights[b], 3);

  // Removing a person keeps the rest of the default (the stale entry is ignored by the app).
  ok(await c.from("people").delete().eq("id", x).select("id"));
  assert.equal(ok(await c.from("trips").select("default_split").eq("id", id).single()).default_split.weights[b], 3);

  ok(await c.from("trips").update({ is_locked: true }).eq("id", id).select("id"));
  assert.match(await errOf(set(null)), /locked/);
  ok(await c.from("trips").update({ is_locked: false }).eq("id", id).select("id"));
  assert.equal(ok(await set(null)).default_split, null);
  const acts = (await activity(c, id)).filter((r) => r.action === "trip.default_split_changed").map((r) => [r.details.from, r.details.to]);
  assert.deepEqual(acts, [[null, "percent"], ["percent", "shares"], ["shares", null]]);
});

test("money given: admin and editable links record transfers; balances move, spending doesn't; auto-lock when settled", { skip }, async () => {
  const c = await signUp();
  const id = ok(await c.from("trips").insert({ name: "Loans" }).select("id").single()).id;
  const [a, b, x] = ok(await c.from("people").insert([["A", null], ["B", null], ["C", "Fam"]].map(([name, family]) => ({ trip_id: id, name, family }))).select("id")).map((p) => p.id);
  const give = (from, to, amount, extra = {}) => c.rpc("trip_add_transfer", { p_trip: id, p_token: null, p_from: from, p_to: to, p_amount: amount, p_date: "2026-12-20", ...extra });

  // A lends B 500: B now owes A 500. Not locked: A and B aren't even.
  const r1 = ok(await give(a, b, 500, { p_description: "  Cash for fuel ", p_notes: "Returned later" }));
  assert.equal(r1.expense.kind, "transfer");
  assert.equal(r1.expense.description, "Cash for fuel");
  assert.equal(r1.expense.added_via, "owner");
  assert.equal(r1.trip.is_locked, false);
  assert.equal(ok(await give(b, a, 1, { p_description: "" })).expense.description, "Money given");
  assert.match(await errOf(give(a, a, 10)), /two different people/);
  assert.match(await errOf(give(a, b, 0)), /above 0/);
  assert.match(await errOf(give(a, b, 1.005)), /2 decimals/);
  assert.match(await errOf(give(a, b, 5, { p_date: null })), /Choose a date/);
  assert.match(await errOf(give(a, crypto.randomUUID(), 5)), /not part of this trip/);
  // Transfers have no category, other currency or split.
  const t1 = r1.expense.id;
  assert.match(await errOf(c.from("expenses").update({ category: "food" }).eq("id", t1).select("id")), /no category/);
  assert.match(await errOf(c.from("expenses").update({ split_among: [b, x] }).eq("id", t1).select("id")), /one other person/);
  // Owner edits it; kind can't change.
  const ed = ok(await c.from("expenses").update({ amount: 400, kind: "expense" }).eq("id", t1).select("kind,amount").single());
  assert.deepEqual([ed.kind, Number(ed.amount)], ["transfer", 400]);
  const bal = async () => Object.fromEntries(ok(await c.rpc("trip_balances", { p_trip: id })).map((r) => [r.person_id, Number(r.bal)]));
  assert.deepEqual(await bal(), { [a]: 39900, [b]: -39900, [x]: 0 });

  // Editable link records and edits; readonly can't. Same-family check doesn't apply.
  const [ed1, ro] = ok(await c.from("share_links").insert([{ trip_id: id, permission: "editable" }, { trip_id: id, permission: "readonly" }]).select("token,permission"))
    .sort((p, q) => p.permission.localeCompare(q.permission)).map((l) => l.token);
  const viaLink = (token, from, to, amount) => anon.rpc("trip_add_transfer", { p_trip: null, p_token: token, p_from: from, p_to: to, p_amount: amount, p_date: "2026-12-20" });
  assert.match(await errOf(viaLink(ro, x, a, 10)), /readonly/);
  const lr = ok(await viaLink(ed1, x, a, 10));
  assert.equal(lr.expense.added_via, "link");
  const le = ok(await anon.rpc("trip_update_expense", { p_token: ed1, p_id: lr.expense.id, p_description: "Snacks money", p_amount: 20, p_paid_by: x, p_date: "2026-12-20", p_split_among: [a], p_shares: null }));
  assert.deepEqual([le.kind, Number(le.amount), le.description], ["transfer", 20, "Snacks money"]);
  // Another trip's owner can't record on this trip.
  const other = await signUp();
  assert.match(await errOf(other.rpc("trip_add_transfer", { p_trip: id, p_token: null, p_from: a, p_to: b, p_amount: 5, p_date: "2026-12-20" })), /permission/);

  // Paying everything back settles the trip and locks it automatically.
  // Balances now: A +399 - 20 = 379... A: 39900-2000=37900, B: -39900, C: +2000.
  const r2 = ok(await give(b, a, 379));
  assert.equal(r2.trip.is_locked, false);
  const r3 = ok(await give(b, x, 20));
  assert.equal(r3.trip.is_locked, true);
  assert.match(await errOf(give(a, b, 1)), /locked/);
  assert.match(await errOf(viaLink(ed1, a, b, 1)), /locked/);

  const acts = (await activity(c, id)).map((r) => r.action);
  assert.ok(acts.includes("transfer.added") && acts.includes("transfer.edited"));
  assert.equal(acts.filter((x) => x === "trip.locked").length, 1);
  const lockAct = (await activity(c, id)).find((r) => r.action === "trip.locked");
  assert.equal(lockAct.details.auto, true);
  ok(await c.from("trips").update({ is_locked: false }).eq("id", id).select("id"));
  ok(await c.from("expenses").delete().eq("id", t1));
  assert.ok((await activity(c, id)).some((r) => r.action === "transfer.deleted" && r.details.description === "Cash for fuel"));
  // Undo of a delete re-inserts it as money given (same id).
  const gone = r1.expense;
  ok(await c.from("expenses").insert({ id: gone.id, trip_id: id, description: gone.description, amount: 400, paid_by: a, expense_date: gone.expense_date,
    split_among: [b], kind: "transfer", added_via: "owner" }).select("id").single());
  assert.equal(ok(await c.from("expenses").select("kind").eq("id", gone.id).single()).kind, "transfer");
  // Export and import keep transfers, outside spending, with the same balances.
  const src = await loadTrip(c, id);
  const { data, preview } = parseTripFile(JSON.stringify(buildTripExport(src)));
  assert.equal(preview.expenseCount, 0);
  assert.equal(preview.total, 0);
  const copy = ok(await c.rpc("import_trip", { p_data: data }));
  const kinds = ok(await c.from("expenses").select("kind").eq("trip_id", copy)).map((r) => r.kind);
  assert.deepEqual(kinds, Array(5).fill("transfer"));
  const sum = (bals) => Object.values(bals).sort((p, q) => p - q);
  const copyBal = Object.values(Object.fromEntries(ok(await c.rpc("trip_balances", { p_trip: copy })).map((r) => [r.person_id, Number(r.bal)])));
  assert.deepEqual(copyBal.sort((p, q) => p - q), sum(await bal()));
});

test("two people deleted from one trip at the same time both go through", { skip }, async () => {
  const c = await signUp();
  const id = ok(await c.from("trips").insert({ name: "Race" }).select("id").single()).id;
  for (let round = 0; round < 5; round++) {
    const ids = ok(await c.from("people").insert([{ trip_id: id, name: `X${round}` }, { trip_id: id, name: `Y${round}` }]).select("id")).map((p) => p.id);
    const res = await Promise.all(ids.map((pid) => c.from("people").delete().eq("id", pid).select("id")));
    for (const r of res) assert.equal(r.error, null, r.error?.message);
  }
});
