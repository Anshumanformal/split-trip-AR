"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { setFavorite, useTrips } from "@/lib/useTrips";
import { recentTrips } from "@/lib/recent";
import { useBreadcrumbs } from "@/components/AppShell";
import ImportTrip from "@/components/ImportTrip";
import NewTripButton from "@/components/NewTripButton";
import { CombinedReportButton } from "@/components/ReportButtons";
import TripCard from "@/components/TripCard";
import TrashList from "@/components/TrashList";
import RecentLinks from "@/components/RecentLinks";
import { useToast } from "@/components/ui/Toast";
import Icon from "@/components/ui/Icon";
import { Alert, EmptyState, Skeleton } from "@/components/ui/Primitives";

const SORTS = {
  newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
  oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
  name: (a, b) => a.name.localeCompare(b.name),
  amount: (a, b) => b.total - a.total,
  recent: (a, b) => (b.to || "").localeCompare(a.to || ""),
};

export default function Trips() {
  const { session } = useRequireAuth();
  const router = useRouter();
  const { trips, error, reload, patch } = useTrips(session);
  const toast = useToast();
  const [opened, setOpened] = useState({});
  useEffect(() => setOpened(recentTrips()), []);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("newest");
  useBreadcrumbs([{ label: "My Trips" }]);

  const visible = useMemo(() => {
    if (!trips) return [];
    const q = query.trim().toLowerCase();
    return trips
      .filter((t) => status === "all" || (status === "locked" ? t.isLocked : status === "open" ? !t.isLocked : t.outstanding > 0))
      .filter((t) => !q || t.name.toLowerCase().includes(q) || t.people.some((p) => p.name.toLowerCase().includes(q)))
      .sort(sort === "opened" ? (a, b) => (opened[b.id] || "").localeCompare(opened[a.id] || "") || SORTS.newest(a, b) : SORTS[sort])
      .sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite)); // stable: starred trips first, each group keeps the chosen order
  }, [trips, query, status, sort, opened]);

  async function toggleFavorite(t) {
    const on = !t.isFavorite;
    patch(t.id, { isFavorite: on });
    try {
      await setFavorite(t.id, on);
    } catch (e) {
      patch(t.id, { isFavorite: !on });
      toast(`Couldn't ${on ? "star" : "unstar"} “${t.name}”. ${e.message}`, "error");
    }
  }

  if (!session) return <div className="loading">Loading…</div>;
  const count = (s) => (trips || []).filter((t) => (s === "locked" ? t.isLocked : s === "open" ? !t.isLocked : t.outstanding > 0)).length;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>My Trips</h1>
          <p className="subtitle">Every trip you own. Star the ones you use most to keep them on top.</p>
        </div>
        <div className="page-actions">
          <CombinedReportButton trips={trips} />
          <ImportTrip existingNames={(trips || []).map((t) => t.name)} onImported={(id) => router.push(`/trip/?id=${id}&imported=1`)} />
          <NewTripButton />
        </div>
      </div>

      {error && <div style={{ marginBottom: "var(--space-4)" }}><Alert kind="error" role="alert">{error}</Alert></div>}

      {trips && trips.length > 0 && (
        <div className="toolbar">
          <div className="input-group search">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Search trips or people…" aria-label="Search trips" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="segmented small" role="group" aria-label="Filter by status">
            {[["all", "All", trips.length], ["open", "Open", count("open")], ["locked", "Locked", count("locked")], ["unsettled", "Unsettled", count("unsettled")]].map(([v, label, n]) => (
              <button key={v} type="button" aria-pressed={status === v} className={status === v ? "active" : ""} onClick={() => setStatus(v)}>
                {label} <span className="muted xs">{n}</span>
              </button>
            ))}
          </div>
          <select className="select-sm" style={{ width: "auto" }} aria-label="Sort trips" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="newest">Newest first</option>
            <option value="opened">Recently opened</option>
            <option value="oldest">Oldest first</option>
            <option value="recent">Latest expense</option>
            <option value="amount">Highest spend</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      )}

      {trips === null ? (
        <div className="trip-grid" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} height={220} />)}</div>
      ) : trips.length === 0 ? (
        <div className="card">
          <EmptyState icon="map" title="No trips yet" actions={<NewTripButton label="Create trip" />}>
            Create a trip, or import one a friend exported from SplitTripAR.
          </EmptyState>
        </div>
      ) : visible.length === 0 ? (
        <div className="card">
          <EmptyState icon="search" title="No trips match" actions={<button className="btn btn-secondary" onClick={() => { setQuery(""); setStatus("all"); }}>Clear filters</button>}>
            Try a different search or status filter.
          </EmptyState>
        </div>
      ) : (
        <div className="trip-grid">{visible.map((t) => <TripCard key={t.id} trip={t} onToggleFavorite={toggleFavorite} />)}</div>
      )}

      <RecentLinks hideTripIds={(trips || []).map((t) => t.id)} />

      {trips !== null && <TrashList refreshKey={trips} onRestored={reload} />}
    </>
  );
}
