"use client";

import { useState } from "react";

export default function People({ people, expenses, canAdd = true, canManage, onAdd, onRemove }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
    if (expenses.some((e) => e.paidBy === p.id || e.splitAmong.includes(p.id))) {
      return setError(`${p.name} is part of some expenses. Delete those expenses first.`);
    }
    if (!confirm(`Remove ${p.name} from this trip?`)) return;
    try {
      await onRemove(p.id);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="stack">
      {people.length ? (
        <ul className="chips">
          {people.map((p) => (
            <li key={p.id} className="chip">
              <span className="avatar">{p.name.slice(0, 1).toUpperCase()}</span>
              {p.name}
              {canManage && <button className="chip-x" title={`Remove ${p.name}`} onClick={() => remove(p)}>×</button>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">No one here yet.{canAdd && " Add everyone who shares expenses on this trip."}</p>
      )}
      {canAdd && (
        <form onSubmit={submit} className="row">
          <input className="grow" placeholder="Add a person (e.g. your name)" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-secondary" disabled={busy || !name.trim()}>Add</button>
        </form>
      )}
      {error && <p className="alert alert-error">{error}</p>}
    </div>
  );
}
