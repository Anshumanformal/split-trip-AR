"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase, check } from "./supabase";
import { mapExpense } from "./tripApi";
import { settleUp, spendingOnly } from "./calc";

// Loads the signed-in owner's trips with people and expenses (read-only), and derives
// per-trip figures from the existing calculation helpers. No new tables or columns.
export function summarizeTrip(t) {
  const people = t.people || [];
  const expenses = (t.expenses || []).map(mapExpense);
  const spend = spendingOnly(expenses);
  const total = spend.reduce((s, e) => s + e.amount, 0);
  const su = settleUp(people, expenses);
  const settlements = [...su.families, ...su.within];
  const outstanding = settlements.reduce((s, x) => s + x.amt, 0) / 100;
  const dates = spend.map((e) => e.date).sort();
  return {
    id: t.id, name: t.name, description: t.description || "", currency: t.currency || "INR", isLocked: Boolean(t.is_locked), isFavorite: Boolean(t.is_favorite), createdAt: t.created_at,
    people, expenses, spend, total, settlements, outstanding,
    from: dates[0] || null, to: dates[dates.length - 1] || null,
    links: t.share_links?.[0]?.count ?? 0,
  };
}

export function useTrips(session) {
  const [trips, setTrips] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const rows = check(await supabase
        .from("trips")
        .select("id,name,description,currency,is_locked,is_favorite,created_at,people(id,name,family),expenses(*),share_links(count)")
        .is("share_links.revoked_at", null)
        .order("created_at", { ascending: false }));
      setTrips(rows.map(summarizeTrip));
      setError("");
    } catch (e) {
      setError(e.message);
      setTrips((t) => t ?? []);
    }
  }, []);

  useEffect(() => {
    if (session) load();
  }, [session, load]);

  const patch = useCallback((id, changes) => setTrips((ts) => ts && ts.map((t) => (t.id === id ? { ...t, ...changes } : t))), []);

  return { trips, error, reload: load, patch };
}

export async function createTrip(name, description = "", currency = "INR") {
  return check(await supabase.from("trips").insert({ name, description: description.trim() || null, currency }).select("id").single());
}

export async function setFavorite(id, on) {
  check(await supabase.from("trips").update({ is_favorite: on }).eq("id", id).select("id").single());
}
