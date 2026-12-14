// Two data adapters with the same shape, so TripView works for both the
// signed-in owner (direct table access, protected by RLS) and anonymous
// share-link users (token-checked database functions only).
import { supabase, check } from "./supabase";

export function mapExpense(r) {
  return {
    id: r.id,
    description: r.description,
    amount: Number(r.amount),
    paidBy: r.paid_by,
    date: r.expense_date,
    splitAmong: r.split_among,
    shares: r.shares ? Object.fromEntries(Object.entries(r.shares).map(([k, v]) => [k, Number(v)])) : null,
    addedVia: r.added_via,
    createdAt: Date.parse(r.created_at),
  };
}

export function ownerApi(tripId) {
  return {
    canManage: true,
    async load() {
      const [trip, people, expenses] = await Promise.all([
        supabase.from("trips").select("id,name,share_token,link_enabled").eq("id", tripId).maybeSingle(),
        supabase.from("people").select("id,name").eq("trip_id", tripId).order("created_at"),
        supabase.from("expenses").select("*").eq("trip_id", tripId).order("created_at"),
      ]);
      const t = check(trip);
      if (!t) throw new Error("Trip not found.");
      return { trip: t, people: check(people), expenses: check(expenses).map(mapExpense) };
    },
    async addPerson(name) {
      return check(await supabase.from("people").insert({ trip_id: tripId, name }).select("id,name").single());
    },
    async removePerson(id) {
      check(await supabase.from("people").delete().eq("id", id));
    },
    async addExpense(e) {
      const row = check(await supabase.from("expenses").insert({
        trip_id: tripId, description: e.description, amount: e.amount, paid_by: e.paidBy,
        expense_date: e.date, split_among: e.splitAmong, shares: e.shares,
      }).select("*").single());
      return mapExpense(row);
    },
    async updateExpense(id, e) {
      // Updates the existing row in place (same id, trip and added_via). RLS limits this
      // to the trip owner; the validate_expense trigger re-checks payer and split.
      const rows = check(await supabase.from("expenses").update({
        description: e.description, amount: e.amount, paid_by: e.paidBy,
        expense_date: e.date, split_among: e.splitAmong, shares: e.shares,
      }).eq("id", id).eq("trip_id", tripId).select("*"));
      if (!rows.length) throw new Error("This expense no longer exists or you don't have permission to edit it.");
      return mapExpense(rows[0]);
    },
    async removeExpense(id) {
      check(await supabase.from("expenses").delete().eq("id", id));
    },
    async updateTrip(patch) {
      return check(await supabase.from("trips").update(patch).eq("id", tripId)
        .select("id,name,share_token,link_enabled").single());
    },
    async deleteTrip() {
      check(await supabase.from("trips").delete().eq("id", tripId));
    },
  };
}

export function publicApi(token) {
  return {
    canManage: false,
    async load() {
      const data = check(await supabase.rpc("trip_by_token", { p_token: token }));
      return { trip: data.trip, people: data.people, expenses: data.expenses.map(mapExpense) };
    },
    async addPerson(name) {
      return check(await supabase.rpc("trip_add_person", { p_token: token, p_name: name }));
    },
    async addExpense(e) {
      const row = check(await supabase.rpc("trip_add_expense", {
        p_token: token, p_description: e.description, p_amount: e.amount, p_paid_by: e.paidBy,
        p_date: e.date, p_split_among: e.splitAmong, p_shares: e.shares,
      }));
      return mapExpense(row);
    },
  };
}

/** Imports a validated trip file as a new trip owned by the signed-in user. Returns the new trip id. */
export async function importTrip(fileData) {
  return check(await supabase.rpc("import_trip", { p_data: fileData }));
}
