// Integration tests against a real Supabase database with supabase/schema.sql applied.
// Opt-in: SUPABASE_TEST_URL=... SUPABASE_TEST_KEY=<publishable key> npm test
// Uses throwaway sign-ups, so email confirmation must be off (the default for `supabase start`).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { buildTripExport } from "../lib/tripFile.js";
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
  // Same family: rejected. Overpaying a family's debt: rejected.
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.b, p_to: f.a, p_amount: 200 })), /same family/);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.c, p_to: f.a, p_amount: 600.01 })), /Balances have changed/);
  assert.match(await errOf(alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.a, p_to: f.c, p_amount: 1 })), /Balances have changed/);
  // C alone owes only 200, but pays the whole Iyer family's 600 to A (who is owed 800 personally).
  const res = ok(await alice.rpc("trip_mark_paid", { p_trip: f.tripId, p_from: f.c, p_to: f.a, p_amount: 600 }));
  assert.equal(res.trip.is_locked, true);
  const bal = Object.fromEntries(ok(await alice.rpc("trip_balances", { p_trip: f.tripId })).map((r) => [r.person_id, Number(r.bal)]));
  assert.deepEqual([f.a, f.b, f.c, f.d, f.e].map((id) => bal[id]), [20000, -20000, 40000, -20000, -20000]);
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
