import { supabase, check } from "./supabase";

// Trash (soft delete). Trashed trips are hidden by RLS and permanently deleted after 30 days.
export async function trashTrip(tripId) {
  check(await supabase.rpc("trash_trip", { p_trip: tripId }));
}

export async function restoreTrip(tripId) {
  check(await supabase.rpc("restore_trip", { p_trip: tripId }));
}

// [{ id, name, deleted_at, purge_at, people_count, expense_count }], newest first.
// The server first purges this user's trips that have been in the trash for over 30 days.
export async function listTrashed() {
  return check(await supabase.rpc("trashed_trips")) || [];
}

// "Delete forever": only works on a trip that is already in the trash.
export async function purgeTrip(tripId) {
  check(await supabase.rpc("purge_trip", { p_trip: tripId }));
}
