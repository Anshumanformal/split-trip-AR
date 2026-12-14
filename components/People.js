"use client";

import { useState } from "react";
import { computeTotals, spendingOnly } from "@/lib/calc";
import { money } from "@/lib/format";
import Icon from "./ui/Icon";
import { useConfirm } from "./ui/Confirm";
import { useToast } from "./ui/Toast";
import { Avatar, EmptyState } from "./ui/Primitives";

export default function People({ people, expenses, canAdd = true, canManage, onAdd, onRemove }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const totals = computeTotals(people, spendingOnly(expenses));

  async function submit(ev) {
    ev.preventDefault();
    setError("");
    const n = name.trim();
    if (!n) return;
    if (people.some((p) => p.name.toLowerCase() === n.toLowerCase())) return setError(`"${n}" is already in this trip.`);
    setBusy(true);
    try {
      await onAdd(n);
      setName("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(p) {
    setError("");
    // Quick check on the data shown; the server has the final say (someone may have just used this person).
    if (expenses.some((e) => e.paidBy === p.id || e.splitAmong.includes(p.id))) {
      return setError(`${p.name} is part of some expenses. Delete those expenses first.`);
    }
    const ok = await confirm({ title: `Remove ${p.name}?`, message: `${p.name} will be removed from this trip.`, tone: "danger", icon: "user", confirmLabel: "Remove" });
    if (!ok) return;
    try {
      await onRemove(p.id);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  return (
    <div className="card card-flush">
      <div className="list-head">
        <div>
          <h2>Participants</h2>
          <p className="muted small">{people.length} {people.length === 1 ? "person" : "people"} on this trip</p>
        </div>
        {canAdd && (
          <form onSubmit={submit} className="row" style={{ flex: "1 1 280px", maxWidth: 420 }}>
            <input className="grow" aria-label="Person's name" placeholder="Add a person (e.g. your name)" maxLength={40} value={name} onChange={(e) => { setName(e.target.value); setError(""); }} />
            <button className="btn btn-secondary" disabled={busy || !name.trim()}><Icon name="userPlus" size={16} /> Add</button>
          </form>
        )}
      </div>
      {error && <div style={{ padding: "var(--space-3) var(--space-5) 0" }}><div className="alert alert-error" role="alert"><Icon name="alert" /><div className="alert-body">{error}</div></div></div>}
      {people.length ? (
        <ul className="people-list">
          {people.map((p) => {
            const t = totals[p.id];
            return (
              <li key={p.id}>
                <Avatar name={p.name} size="lg" />
                <div className="grow">
                  <div className="strong">{p.name}</div>
                  <div className="xs muted tabular">Paid {money(t.paid / 100)} · Share {money(t.share / 100)}</div>
                </div>
                {canManage && (
                  <button className="icon-btn danger" title={`Remove ${p.name}`} aria-label={`Remove ${p.name}`} onClick={() => remove(p)}>
                    <Icon name="x" size={16} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState icon="users" title="No one here yet">
          {canAdd ? "Add everyone who shares expenses on this trip." : "The trip owner hasn't added anyone yet."}
        </EmptyState>
      )}
    </div>
  );
}
