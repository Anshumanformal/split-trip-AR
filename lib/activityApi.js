import { supabase, check } from "./supabase";

export const ACTIVITY_PAGE = 50;

// Owner only (RLS). Newest first; pass the last row's id as `before` to load the next (older) page.
export async function loadActivity(tripId, { before } = {}) {
  let q = supabase
    .from("trip_activity")
    .select("id,created_at,action,actor,link_permission,details")
    .eq("trip_id", tripId)
    .order("id", { ascending: false })
    .limit(ACTIVITY_PAGE + 1);
  if (before != null) q = q.lt("id", before);
  const rows = check(await q);
  return { rows: rows.slice(0, ACTIVITY_PAGE), hasMore: rows.length > ACTIVITY_PAGE };
}
