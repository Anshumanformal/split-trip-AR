"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { supabase, check } from "@/lib/supabase";
import ImportTrip from "@/components/ImportTrip";

export default function Dashboard() {
  const { session, loading } = useAuth();
  const router = useRouter();
  const [trips, setTrips] = useState(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && !session) router.replace("/");
  }, [loading, session, router]);

  useEffect(() => {
    if (!session) return;
    supabase
      .from("trips")
      .select("id,name,is_locked,created_at,people(count),expenses(count),share_links(count)")
      .is("share_links.revoked_at", null)
      .order("created_at", { ascending: false })
      .then((res) => setTrips(check(res)))
      .catch((e) => setError(e.message));
  }, [session]);

  async function create(ev) {
    ev.preventDefault();
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    setError("");
    try {
      const trip = check(await supabase.from("trips").insert({ name: n }).select("id").single());
      router.push(`/trip/?id=${trip.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  if (!session) return <div className="loading">Loading…</div>;

  return (
    <div className="stack-lg">
      <div>
        <h1>Your trips</h1>
        <p className="muted">Create a trip, then share its link so friends can add expenses.</p>
      </div>

      <form onSubmit={create} className="card row">
        <input className="grow" placeholder="New trip name, e.g. Goa 2026" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? "Creating…" : "+ Create trip"}</button>
      </form>
      {error && <p className="alert alert-error">{error}</p>}
      <ImportTrip
        existingNames={(trips || []).map((t) => t.name)}
        onImported={(id) => router.push(`/trip/?id=${id}&imported=1`)}
      />

      {trips === null ? (
        <div className="loading">Loading trips…</div>
      ) : trips.length === 0 ? (
        <div className="card empty-state">
          <div className="empty-icon">🧳</div>
          <p>No trips yet. Create your first one above.</p>
        </div>
      ) : (
        <div className="trip-grid">
          {trips.map((t) => (
            <Link key={t.id} href={`/trip/?id=${t.id}`} className="card trip-card">
              <div className="trip-card-title">{t.name}</div>
              <div className="muted small">
                {t.people[0]?.count ?? 0} people · {t.expenses[0]?.count ?? 0} expenses
              </div>
              <div className="row between">
                <span className="muted small">{new Date(t.created_at).toLocaleDateString("en-IN")}</span>
                <span className="row">
                  {t.is_locked && <span className="badge badge-neg">🔒 Locked</span>}
                  <span className="badge">{t.share_links[0]?.count ?? 0} link{t.share_links[0]?.count === 1 ? "" : "s"}</span>
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
