// Two data adapters with the same shape, so TripView works for both the
// signed-in owner (direct table access, protected by RLS) and anonymous
// share-link users (token-checked database functions only).
// Permissions shown in the UI come from the server; the database enforces them
// (trip lock, link permission, ownership) on every write.
import { supabase, check } from "./supabase";
import { todayISO } from "./format";
import { normCategory } from "./categories";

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
    kind: r.kind === "settlement" || r.kind === "transfer" ? r.kind : "expense",
    category: normCategory(r.category),
    notes: r.notes || "",
    splitMode: r.shares ? (r.split_mode === "shares" || r.split_mode === "percent" ? r.split_mode : "exact") : "equal",
    splitWeights: r.split_weights ? Object.fromEntries(Object.entries(r.split_weights).map(([k, v]) => [k, Number(v)])) : null,
    // Paid in another currency (amount is already converted to the trip's currency).
    originalAmount: r.original_currency ? Number(r.original_amount) : null,
    originalCurrency: r.original_currency || null,
    conversionRate: r.original_currency ? Number(r.conversion_rate) : null,
    createdAt: Date.parse(r.created_at),
  };
}

// Optional expense fields, as database columns. Owners write them directly; share links send
// the same object as p_extra.
export function extraCols(e) {
  const mode = e.shares ? (e.splitMode === "shares" || e.splitMode === "percent" ? e.splitMode : "exact") : "equal";
  return {
    notes: e.notes?.trim() || null,
    split_mode: mode,
    split_weights: mode === "equal" ? null : e.splitWeights || null,
    original_amount: e.originalCurrency ? e.originalAmount : null,
    original_currency: e.originalCurrency || null,
    conversion_rate: e.originalCurrency ? e.conversionRate : null,
  };
}

// Receipts and bills: details only (contents are fetched one file at a time). A failure here
// (e.g. the database hasn't been updated for attachments yet) must not stop the trip from loading.
const mapFile = (f) => ({ id: f.id, expenseId: f.expense_id, name: f.name, mime: f.mime, size: f.size, createdAt: Date.parse(f.created_at) });
const loadFiles = (args) => supabase.rpc("trip_files", args).then((r) => (r.error ? [] : (r.data || []).map(mapFile)), () => []);
const fileApi = (key) => ({
  async addFile(expenseId, file) {
    return mapFile(check(await supabase.rpc("expense_file_add", { p_expense: expenseId, p_name: file.name, p_mime: file.mime, p_data: file.data, ...key })));
  },
  async getFile(id) {
    return check(await supabase.rpc("expense_file_get", { p_file: id, ...key }));
  },
});

const TRIP_COLS = "id,name,description,currency,is_locked,locked_at,default_split";
const LINK_COLS = "id,token,permission,created_at";
const PERSON_COLS = "id,name,family,upi_id";

// Person objects are { id, name, family, upiId } (family / upiId: string | null; normalized by the database).
const mapPerson = (p) => ({ id: p.id, name: p.name, family: p.family ?? null, upiId: p.upi_id ?? null });
const familyArg = (family) => (typeof family === "string" && family.trim() ? family : null);

export function ownerApi(tripId) {
  return {
    canManage: true,
    async load() {
      const [trip, people, expenses, links, files] = await Promise.all([
        supabase.from("trips").select(TRIP_COLS).eq("id", tripId).maybeSingle(),
        supabase.from("people").select(PERSON_COLS).eq("trip_id", tripId).order("created_at"),
        supabase.from("expenses").select("*").eq("trip_id", tripId).order("created_at"),
        supabase.from("share_links").select(LINK_COLS).eq("trip_id", tripId).is("revoked_at", null).order("created_at"),
        loadFiles({ p_trip: tripId }),
      ]);
      const t = check(trip);
      if (!t) throw new Error("Trip not found.");
      return {
        trip: t, permission: "owner", links: check(links), files,
        people: check(people).map(mapPerson), expenses: check(expenses).map(mapExpense),
      };
    },
    ...fileApi({}),
    async removeFile(id) {
      return mapFile(check(await supabase.rpc("expense_file_set_removed", { p_file: id, p_remove: true })));
    },
    async restoreFile(id) {
      return mapFile(check(await supabase.rpc("expense_file_set_removed", { p_file: id, p_remove: false })));
    },
    async addPerson(name, family = null) {
      return mapPerson(check(await supabase.from("people").insert({ trip_id: tripId, name, family: familyArg(family) })
        .select(PERSON_COLS).single()));
    },
    // Adds several people at once (from My people), all or none. list: [{ name, family, upiId }].
    async addPeople(list) {
      const rows = list.map((p) => ({ trip_id: tripId, name: p.name, family: familyArg(p.family), upi_id: p.upiId || null }));
      return check(await supabase.from("people").insert(rows).select(PERSON_COLS)).map(mapPerson);
    },
    // Undo of addPeople. All or none: the database refuses if any of them is used by an expense.
    async removePeople(ids) {
      check(await supabase.from("people").delete().eq("trip_id", tripId).in("id", ids));
    },
    // Sets or clears (null / "") a person's family. Rejected by the database while the trip is locked.
    async setFamily(personId, family) {
      const rows = check(await supabase.from("people").update({ family: familyArg(family) })
        .eq("id", personId).eq("trip_id", tripId).select(PERSON_COLS));
      if (!rows.length) throw new Error("This person no longer exists or you don't have permission to edit them.");
      return mapPerson(rows[0]);
    },
    // Sets or clears (null / "") a person's UPI ID. The database validates and lower-cases it.
    async setUpi(personId, upi) {
      const rows = check(await supabase.from("people").update({ upi_id: upi?.trim() || null })
        .eq("id", personId).eq("trip_id", tripId).select(PERSON_COLS));
      if (!rows.length) throw new Error("This person no longer exists or you don't have permission to edit them.");
      return mapPerson(rows[0]);
    },
    async removePerson(id) {
      check(await supabase.from("people").delete().eq("id", id));
    },
    // Undo of removePerson: brings the person back with the same id.
    async restorePerson(p) {
      return mapPerson(check(await supabase.from("people").insert({ id: p.id, trip_id: tripId, name: p.name, family: familyArg(p.family), upi_id: p.upiId || null })
        .select(PERSON_COLS).single()));
    },
    async addExpense(e) {
      const row = check(await supabase.from("expenses").insert({
        trip_id: tripId, description: e.description, amount: e.amount, paid_by: e.paidBy,
        expense_date: e.date, split_among: e.splitAmong, shares: e.shares, category: normCategory(e.category),
        ...extraCols(e),
      }).select("*").single());
      return mapExpense(row);
    },
    async updateExpense(id, e) {
      // Updates the existing row in place (same id, trip and added_via). RLS limits this
      // to the trip owner; the validate_expense trigger re-checks payer and split.
      const rows = check(await supabase.from("expenses").update({
        description: e.description, amount: e.amount, paid_by: e.paidBy,
        expense_date: e.date, split_among: e.splitAmong, shares: e.shares, category: normCategory(e.category),
        ...extraCols(e),
      }).eq("id", id).eq("trip_id", tripId).select("*"));
      if (!rows.length) throw new Error("This expense no longer exists or you don't have permission to edit it.");
      return mapExpense(rows[0]);
    },
    async removeExpense(id) {
      check(await supabase.from("expenses").delete().eq("id", id));
    },
    // Undo of removeExpense: re-inserts the same expense (same id, source and position in the list).
    async restoreExpense(e) {
      const row = check(await supabase.from("expenses").insert({
        id: e.id, trip_id: tripId, description: e.description, amount: e.amount, paid_by: e.paidBy,
        expense_date: e.date, split_among: e.splitAmong, shares: e.shares, added_via: e.addedVia, kind: e.kind || "expense",
        category: normCategory(e.category), created_at: new Date(e.createdAt).toISOString(),
        ...extraCols(e),
      }).select("*").single());
      return mapExpense(row);
    },
    async updateTrip(patch) {
      return check(await supabase.from("trips").update(patch).eq("id", tripId).select(TRIP_COLS).single());
    },
    async setLocked(locked) {
      return check(await supabase.from("trips").update({ is_locked: locked }).eq("id", tripId).select(TRIP_COLS).single());
    },
    addTransfer: (t) => addTransfer({ p_trip: tripId, p_token: null }, t),
    // Admin only: records a payback and, once everyone is settled, locks the trip (in one DB transaction).
    // Dated with the user's local date (the database's own date is UTC).
    async markPaid(from, to, amount) {
      const res = check(await supabase.rpc("trip_mark_paid", {
        p_trip: tripId, p_from: from, p_to: to, p_amount: amount, p_date: todayISO(),
      }));
      return { expense: mapExpense(res.expense), trip: res.trip };
    },
    // Undoes a recorded payment; reopens the trip if it was locked (one DB transaction).
    async unmarkPaid(expenseId) {
      return check(await supabase.rpc("trip_unmark_paid", { p_expense: expenseId }));
    },
    async createLink(permission) {
      return check(await supabase.from("share_links").insert({ trip_id: tripId, permission }).select(LINK_COLS).single());
    },
    async setLinkPermission(id, permission) {
      return check(await supabase.from("share_links").update({ permission }).eq("id", id).eq("trip_id", tripId)
        .select(LINK_COLS).single());
    },
    async revokeLink(id) {
      check(await supabase.from("share_links").update({ revoked_at: new Date().toISOString() }).eq("id", id).eq("trip_id", tripId));
    },
    // Undo of revokeLink (allowed by the database for 5 minutes after revoking).
    async restoreLink(id) {
      return check(await supabase.from("share_links").update({ revoked_at: null }).eq("id", id).eq("trip_id", tripId)
        .select(LINK_COLS).single());
    },
  };
}

export function publicApi(token) {
  return {
    canManage: false,
    async load() {
      const [res, files] = await Promise.all([supabase.rpc("trip_by_token", { p_token: token }), loadFiles({ p_token: token })]);
      const data = check(res);
      return {
        trip: data.trip, permission: data.permission, people: data.people.map(mapPerson), expenses: data.expenses.map(mapExpense), files,
      };
    },
    ...fileApi({ p_token: token }),
    async addPerson(name, family = null) {
      return mapPerson(check(await supabase.rpc("trip_add_person", { p_token: token, p_name: name, p_family: familyArg(family) })));
    },
    // Editable links can only add a missing UPI ID; changing or removing one is owner-only.
    async setUpi(personId, upi) {
      return mapPerson(check(await supabase.rpc("trip_set_upi", { p_token: token, p_person: personId, p_upi: upi })));
    },
    async addExpense(e) {
      const row = check(await supabase.rpc("trip_add_expense", {
        p_token: token, p_description: e.description, p_amount: e.amount, p_paid_by: e.paidBy,
        p_date: e.date, p_split_among: e.splitAmong, p_shares: e.shares, p_category: normCategory(e.category),
        p_extra: extraCols(e),
      }));
      return mapExpense(row);
    },
    async updateExpense(id, e) {
      const row = check(await supabase.rpc("trip_update_expense", {
        p_token: token, p_id: id, p_description: e.description, p_amount: e.amount, p_paid_by: e.paidBy,
        p_date: e.date, p_split_among: e.splitAmong, p_shares: e.shares, p_category: normCategory(e.category),
        p_extra: extraCols(e),
      }));
      return mapExpense(row);
    },
    addTransfer: (t) => addTransfer({ p_trip: null, p_token: token }, t),
  };
}

// Money one person gave another (t: { from, to, amount, date, description, notes }). Returns the new
// row and the trip, which the database locks when this settles everyone.
async function addTransfer(key, t) {
  const res = check(await supabase.rpc("trip_add_transfer", {
    ...key, p_from: t.from, p_to: t.to, p_amount: t.amount, p_date: t.date,
    p_description: t.description?.trim() || null, p_notes: t.notes?.trim() || null,
  }));
  return { expense: mapExpense(res.expense), trip: res.trip };
}

/** Imports a validated trip file as a new trip owned by the signed-in user. Returns the new trip id. */
export async function importTrip(fileData) {
  return check(await supabase.rpc("import_trip", { p_data: fileData }));
}
