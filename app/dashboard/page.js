"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useTrips } from "@/lib/useTrips";
import { money } from "@/lib/format";
import { displayName } from "@/lib/profile";
import { useBreadcrumbs } from "@/components/AppShell";
import ImportTrip from "@/components/ImportTrip";
import NewTripButton from "@/components/NewTripButton";
import TripCard from "@/components/TripCard";
import { BarChart, HBarList, spendingSeries } from "@/components/Charts";
import Icon from "@/components/ui/Icon";
import { Alert, EmptyState, Skeleton, StatCard } from "@/components/ui/Primitives";

function relTime(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function DashboardSkeleton() {
  return (
    <div className="stack-lg" aria-busy="true" aria-label="Loading dashboard">
      <div className="stat-grid">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={110} />)}</div>
      <div className="dash-grid"><Skeleton height={260} /><Skeleton height={260} /></div>
    </div>
  );
}

export default function Dashboard() {
  const { session, user } = useRequireAuth();
  const router = useRouter();
  const { trips, error } = useTrips(session);
  useBreadcrumbs([{ label: "Dashboard" }]);

  const stats = useMemo(() => {
    if (!trips) return null;
    const all = trips.flatMap((t) => t.expenses.map((e) => ({ ...e, trip: t })));
    return {
      total: trips.reduce((s, t) => s + t.total, 0),
      expenses: all.length,
      outstanding: trips.reduce((s, t) => s + t.outstanding, 0),
      unsettledTrips: trips.filter((t) => t.outstanding > 0).length,
      open: trips.filter((t) => !t.isLocked).length,
      locked: trips.filter((t) => t.isLocked).length,
      recent: [...all].sort((a, b) => b.createdAt - a.createdAt).slice(0, 8),
      series: spendingSeries(all, 12),
      byTrip: [...trips].filter((t) => t.total > 0).sort((a, b) => b.total - a.total).slice(0, 6)
        .map((t) => ({ key: t.id, label: t.name, value: t.total })),
    };
  }, [trips]);

  if (!session) return <div className="loading">Loading…</div>;
  const first = displayName(user);

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Welcome back{first ? `, ${first}` : ""}</h1>
          <p className="subtitle">Here&apos;s what&apos;s happening across your trips.</p>
        </div>
        <div className="page-actions">
          <ImportTrip existingNames={(trips || []).map((t) => t.name)} onImported={(id) => router.push(`/trip/?id=${id}&imported=1`)} />
          <NewTripButton />
        </div>
      </div>

      {error && <div style={{ marginBottom: "var(--space-4)" }}><Alert kind="error" role="alert">{error}</Alert></div>}

      {!stats ? <DashboardSkeleton /> : trips.length === 0 ? (
        <div className="card">
          <EmptyState icon="map" title="Create your first trip" actions={<NewTripButton label="Create trip" />}>
            Add the people on your trip, record who paid for what, and SplitTripAR works out who owes whom.
          </EmptyState>
        </div>
      ) : (
        <div className="stack-lg">
          <div className="stat-grid">
            <StatCard label="Total spent" value={money(stats.total)} icon="wallet" tone="primary" sub={`Across ${trips.length} trip${trips.length === 1 ? "" : "s"}`} />
            <StatCard label="Trips" value={trips.length} icon="map" sub={`${stats.open} open · ${stats.locked} locked`} />
            <StatCard label="Active trips" value={stats.open} icon="activity" tone="success" sub="Open for new expenses" />
            <StatCard label="Expenses" value={stats.expenses} icon="receipt" sub="Recorded in total" />
            <StatCard label="Outstanding" value={money(stats.outstanding)} icon="scale" tone={stats.outstanding ? "warning" : "success"}
              sub={stats.unsettledTrips ? `To settle in ${stats.unsettledTrips} trip${stats.unsettledTrips === 1 ? "" : "s"}` : "All trips settled"} />
          </div>

          {stats.expenses > 0 && (
            <div className="dash-grid">
              <section className="card">
                <div className="card-header"><div><h2>Spending trend</h2><p>Expenses by {stats.series[0]?.key.length === 7 ? "month" : "day"}, all trips.</p></div></div>
                <BarChart data={stats.series} label="Spending trend" />
              </section>
              <section className="card">
                <div className="card-header"><div><h2>Spend by trip</h2><p>Your highest-spend trips.</p></div></div>
                <HBarList items={stats.byTrip} />
              </section>
            </div>
          )}

          <div className="dash-grid">
            <section>
              <div className="section-title">
                <h2>Recent trips</h2>
                <Link href="/trips/" className="row small" style={{ gap: 4, fontWeight: 600 }}>View all <Icon name="arrowRight" size={14} /></Link>
              </div>
              <div className="trip-grid">{trips.slice(0, 4).map((t) => <TripCard key={t.id} trip={t} />)}</div>
            </section>
            <section className="card">
              <div className="card-header"><div><h2>Recent activity</h2><p>Latest expenses added to your trips.</p></div></div>
              {stats.recent.length ? (
                <ul className="feed">
                  {stats.recent.map((e) => (
                    <li key={e.id}>
                      <span className="stat-icon"><Icon name={e.addedVia === "link" ? "link" : "receipt"} size={16} /></span>
                      <div className="feed-main">
                        <div className="feed-title truncate">{e.description}</div>
                        <div className="xs muted truncate">
                          <Link href={`/trip/?id=${e.trip.id}`}>{e.trip.name}</Link>
                          {" · "}{e.trip.people.find((p) => p.id === e.paidBy)?.name ?? "(removed)"} paid
                          {e.addedVia === "link" ? " · via link" : ""} · {relTime(e.createdAt)}
                        </div>
                      </div>
                      <span className="feed-amt">{money(e.amount)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon="activity" title="No activity yet">Expenses you or your friends add will show up here.</EmptyState>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
