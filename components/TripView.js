"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import ExpenseForm from "./ExpenseForm";
import People from "./People";
import Summary from "./Summary";
import ExpenseList from "./ExpenseList";
import SharePanel from "./SharePanel";
import { money, todayISO, prettyDate } from "@/lib/format";
import { buildTripExport, tripFileName } from "@/lib/tripFile";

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

  const actions = {
    addPerson: async (name) => patch({ people: [...people, await api.addPerson(name)] }),
    removePerson: async (id) => {
      await api.removePerson(id);
      patch({ people: people.filter((p) => p.id !== id) });
    },
    addExpense: async (e) => {
      const created = await api.addExpense(e);
      patch({ expenses: [...expenses, created] });
      flash("Expense added.", "ok");
    },
    updateExpense: async (id, e) => {
      const updated = await api.updateExpense(id, e); // errors are shown inside the edit form
      setData((d) => ({ ...d, expenses: d.expenses.map((x) => (x.id === id ? updated : x)) }));
      setEditing(null);
      flash("Expense updated.", "ok");
    },
    removeExpense: async (id) => {
      try {
        await api.removeExpense(id);
        patch({ expenses: expenses.filter((e) => e.id !== id) });
      } catch (e) {
        flash(e.message);
      }
    },
    updateTrip: async (p) => {
      try {
        patch({ trip: await api.updateTrip(p) });
      } catch (e) {
        flash(e.message);
      }
    },
  };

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
          <h1>{trip.name}</h1>
          <p className="muted">
            {people.length} {people.length === 1 ? "person" : "people"} · {expenses.length} expense{expenses.length === 1 ? "" : "s"} ·{" "}
            {money(expenses.reduce((s, e) => s + e.amount, 0))} total
          </p>
        </div>
        <div className="row">
          <button className="btn btn-ghost btn-sm" onClick={load} disabled={refreshing}>{refreshing ? "Refreshing…" : "↻ Refresh"}</button>
          <button className="btn btn-ghost btn-sm" onClick={exportTrip} disabled={exporting}>{exporting ? "Exporting…" : "⬇ Export trip"}</button>
          {api.canManage && (
            <>
              <button className="btn btn-ghost btn-sm" onClick={rename}>Rename</button>
              <button className="btn btn-danger btn-sm" onClick={remove}>Delete trip</button>
            </>
          )}
        </div>
      </div>

      {notice && <div className={`toast ${notice.kind === "ok" ? "toast-ok" : "toast-error"}`}>{notice.text}</div>}

      {api.canManage ? (
        <SharePanel trip={trip} onUpdate={actions.updateTrip} />
      ) : (
        <div className="alert alert-info">
          You&apos;re adding expenses to <strong>{trip.name}</strong> through a shared link. No sign-in needed. Only the
          trip owner can edit or delete entries.
        </div>
      )}

      <div className="columns">
        <div className="stack-lg">
          <section className="card">
            <h2>Add expense</h2>
            <ExpenseForm people={people} onSubmit={actions.addExpense} />
          </section>
          <section className="card">
            <h2>People</h2>
            <People
              people={people} expenses={expenses} canManage={api.canManage}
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
              people={people} expenses={filtered} canManage={api.canManage}
              onEdit={setEditing} onRemove={actions.removeExpense}
            />
          </section>
        </div>
      </div>

      {editing && (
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
