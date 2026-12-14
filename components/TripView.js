"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import ExpenseForm from "./ExpenseForm";
import People from "./People";
import Summary from "./Summary";
import ExpenseList from "./ExpenseList";
import SharePanel from "./SharePanel";
import { money, todayISO, prettyDate } from "@/lib/format";
import { buildTripExport, tripFileName } from "@/lib/tripFile";
import { computeTotals, computeSettlements } from "@/lib/calc";

export default function TripView({ api, onDeleted, initialNotice = null }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filterDate, setFilterDate] = useState(null); // null = all time
  const [editing, setEditing] = useState(null); // expense being edited
  const [exporting, setExporting] = useState(false);

  const flash = useCallback((text, kind = "error") => {
    setNotice({ text, kind });
    setTimeout(() => setNotice(null), 5000);
  }, []);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setData(await api.load());
      setLoadError("");
    } catch (e) {
      setLoadError(e.message);
    } finally {
      setRefreshing(false);
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  // Pick up changes made elsewhere (e.g. the admin locking the trip) when the tab is shown again.
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  useEffect(() => {
    if (initialNotice) flash(initialNotice, "ok");
  }, [initialNotice, flash]);

  useEffect(() => {
    if (!editing) return;
    const onKey = (ev) => ev.key === "Escape" && setEditing(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  const filtered = useMemo(
    () => (data ? (filterDate ? data.expenses.filter((e) => e.date === filterDate) : data.expenses) : []),
    [data, filterDate],
  );

  if (loadError && !data) {
    return (
      <div className="card narrow">
        <h2>Can&apos;t open this trip</h2>
        <p className="muted">{loadError}</p>
      </div>
    );
  }
  if (!data) return <div className="loading">Loading trip…</div>;

  const { trip, people, expenses } = data;
  const total = filtered.reduce((s, e) => s + e.amount, 0);
  const patch = (p) => setData((d) => ({ ...d, ...p }));

  // UI permissions mirror what the server enforces: the trip lock always wins over link permissions.
  const isOwner = api.canManage;
  const locked = Boolean(trip.is_locked);
  const readonlyLink = !isOwner && data.permission !== "editable";
  const canEdit = !locked && !readonlyLink; // add/edit people and expenses
  const canDelete = isOwner && !locked;

  // A rejected write usually means the page is stale (e.g. the trip was just locked): reload it.
  const write = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      load();
      throw e;
    }
  };
  const flashErrors = (fn) => fn().catch((e) => flash(e.message));

  const actions = {
    addPerson: (name) => write(async () => patch({ people: [...people, await api.addPerson(name)] })),
    removePerson: (id) => write(async () => {
      await api.removePerson(id);
      patch({ people: people.filter((p) => p.id !== id) });
    }),
    addExpense: (e) => write(async () => {
      const created = await api.addExpense(e);
      patch({ expenses: [...expenses, created] });
      flash("Expense added.", "ok");
    }),
    updateExpense: (id, e) => write(async () => {
      const updated = await api.updateExpense(id, e); // errors are shown inside the edit form
      setData((d) => ({ ...d, expenses: d.expenses.map((x) => (x.id === id ? updated : x)) }));
      setEditing(null);
      flash("Expense updated.", "ok");
    }),
    removeExpense: (id) => flashErrors(() => write(async () => {
      await api.removeExpense(id);
      patch({ expenses: expenses.filter((e) => e.id !== id) });
    })),
    updateTrip: (p) => flashErrors(() => write(async () => patch({ trip: await api.updateTrip(p) }))),
  };

  async function toggleLock() {
    if (locked) {
      if (!confirm(`Unlock "${trip.name}"? Expenses can be added and changed again, according to each share link's permission.`)) return;
    } else {
      const unsettled = computeSettlements(computeTotals(people, expenses)).length > 0;
      const msg = `Lock "${trip.name}"?\n\nThe trip becomes read-only for everyone, including you and Editable links: ` +
        "no expenses or people can be added, edited or deleted. Viewing and export keep working. You can unlock it later." +
        (unsettled ? "\n\nNote: balances aren't settled yet." : "");
      if (!confirm(msg)) return;
    }
    setEditing(null);
    try {
      patch({ trip: await api.setLocked(!locked) });
      flash(locked ? "Trip unlocked." : "Trip locked.", "ok");
    } catch (e) {
      flash(e.message);
      load();
    }
  }

  async function rename() {
    const name = (prompt("Trip name:", trip.name) || "").trim();
    if (name && name !== trip.name) await actions.updateTrip({ name: name.slice(0, 60) });
  }

  async function exportTrip() {
    setExporting(true);
    try {
      // Export the latest saved data, including anything added via the link since the page loaded.
      const fresh = await api.load();
      setData(fresh);
      const blob = new Blob([JSON.stringify(buildTripExport(fresh), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = tripFileName(fresh.trip.name);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      flash("Trip exported.", "ok");
    } catch (e) {
      flash(`Export failed: ${e.message}`);
    } finally {
      setExporting(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete "${trip.name}" with all its people and expenses? This cannot be undone.`)) return;
    try {
      await api.deleteTrip();
      onDeleted?.();
    } catch (e) {
      flash(e.message);
    }
  }

  return (
    <div className="stack-lg">
      <div className="trip-head">
        <div>
          <h1>
            {trip.name}{" "}
            {locked ? <span className="badge badge-neg status-badge">🔒 Locked</span> : <span className="badge badge-pos status-badge">Open</span>}
            {readonlyLink && <span className="badge status-badge">👁 Readonly</span>}
          </h1>
          <p className="muted">
            {people.length} {people.length === 1 ? "person" : "people"} · {expenses.length} expense{expenses.length === 1 ? "" : "s"} ·{" "}
            {money(expenses.reduce((s, e) => s + e.amount, 0))} total
          </p>
        </div>
        <div className="row">
          <button className="btn btn-ghost btn-sm" onClick={load} disabled={refreshing}>{refreshing ? "Refreshing…" : "↻ Refresh"}</button>
          <button className="btn btn-ghost btn-sm" onClick={exportTrip} disabled={exporting}>{exporting ? "Exporting…" : "⬇ Export trip"}</button>
          {isOwner && (locked ? (
            <button className="btn btn-secondary btn-sm" onClick={toggleLock}>🔓 Unlock trip</button>
          ) : (
            <>
              <button className="btn btn-ghost btn-sm" onClick={rename}>Rename</button>
              <button className="btn btn-secondary btn-sm" onClick={toggleLock}>🔒 Lock trip</button>
              <button className="btn btn-danger btn-sm" onClick={remove}>Delete trip</button>
            </>
          ))}
        </div>
      </div>

      {notice && <div className={`toast ${notice.kind === "ok" ? "toast-ok" : "toast-error"}`}>{notice.text}</div>}

      {locked && (
        <div className="alert alert-locked" role="status">
          {isOwner
            ? "🔒 This trip is locked. Nobody, including you, can add, edit or delete anything until you unlock it. Viewing and export still work."
            : "🔒 This trip has been closed by the admin. You can view expenses but cannot make changes."}
        </div>
      )}
      {!isOwner && !locked && (
        readonlyLink ? (
          <div className="alert alert-info" role="status">👁 You have readonly access to this trip.</div>
        ) : (
          <div className="alert alert-info">
            You&apos;re adding expenses to <strong>{trip.name}</strong> through a shared link. No sign-in needed. You can
            add and edit expenses; only the trip owner can delete entries.
          </div>
        )
      )}

      {isOwner && <SharePanel trip={trip} links={data.links} api={api} onChange={(links) => patch({ links })} onError={flash} />}

      <div className="columns">
        <div className="stack-lg">
          {canEdit && (
            <section className="card">
              <h2>Add expense</h2>
              <ExpenseForm people={people} onSubmit={actions.addExpense} />
            </section>
          )}
          <section className="card">
            <h2>People</h2>
            <People
              people={people} expenses={expenses} canAdd={canEdit} canManage={canDelete}
              onAdd={actions.addPerson} onRemove={actions.removePerson}
            />
          </section>
        </div>

        <div className="stack-lg">
          <section className="card">
            <div className="row between wrap">
              <h2>Balances</h2>
              <div className="segmented small">
                <button className={filterDate === null ? "active" : ""} onClick={() => setFilterDate(null)}>All time</button>
                <button className={filterDate === todayISO() ? "active" : ""} onClick={() => setFilterDate(todayISO())}>Today</button>
                <input type="date" className="date-pill" value={filterDate || ""} onChange={(e) => setFilterDate(e.target.value || null)} />
              </div>
            </div>
            <div className="stats">
              <div className="stat">
                <span className="stat-label">{filterDate ? prettyDate(filterDate) : "All time"}</span>
                <span className="stat-value">{money(total)}</span>
              </div>
              <div className="stat">
                <span className="stat-label">Expenses</span>
                <span className="stat-value">{filtered.length}</span>
              </div>
            </div>
            <Summary people={people} expenses={filtered} />
          </section>

          <section className="card">
            <h2>Expenses</h2>
            <ExpenseList
              people={people} expenses={filtered} canEdit={canEdit} canDelete={canDelete} showSource={isOwner}
              onEdit={setEditing} onRemove={actions.removeExpense}
            />
          </section>
        </div>
      </div>

      {editing && canEdit && (
        <div className="modal-backdrop" onMouseDown={(ev) => ev.target === ev.currentTarget && setEditing(null)}>
          <section className="card modal" role="dialog" aria-modal="true" aria-labelledby="edit-expense-title">
            <h2 id="edit-expense-title">Edit expense</h2>
            <ExpenseForm
              key={editing.id} people={people} initial={editing}
              onSubmit={(e) => actions.updateExpense(editing.id, e)} onCancel={() => setEditing(null)}
            />
          </section>
        </div>
      )}
    </div>
  );
}
