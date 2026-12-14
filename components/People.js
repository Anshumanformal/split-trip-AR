"use client";

import { useId, useState } from "react";
import { computeFamilyTotals, computeTotals, normFamily, spendingOnly } from "@/lib/calc";
import { money } from "@/lib/format";
import Icon from "./ui/Icon";
import { useConfirm } from "./ui/Confirm";
import { useToast } from "./ui/Toast";
import { Avatar, EmptyState } from "./ui/Primitives";
import { familyIndex, familyLabel, familyNames, headcount } from "./families";

// Reuses the existing spelling when a family name matches one already on the trip ("sharma" -> "Sharma").
const matchFamily = (typed, names) => {
  const n = normFamily(typed);
  return names.find((x) => x.toLowerCase() === n.toLowerCase()) ?? n;
};

// Owner only: inline editor to move a person into a family, or out of it (empty = no family).
function FamilyEditor({ person, listId, names, onSave, onClose }) {
  const [value, setValue] = useState(normFamily(person.family));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(ev) {
    ev.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave(person.id, matchFamily(value, names) || null);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <form className="family-editor" onSubmit={submit} noValidate>
      <input
        autoFocus className="input-sm grow" list={listId} maxLength={40} placeholder="Family name (empty = no family)"
        aria-label={`${person.name}'s family`} value={value}
        onChange={(e) => { setValue(e.target.value); setError(""); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}
      />
      <div className="row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-secondary btn-sm" disabled={busy}>{busy && <span className="spinner" />} Save</button>
      </div>
      {error && <span className="field-error" role="alert"><Icon name="alert" size={12} />{error}</span>}
    </form>
  );
}

// canAdd: add people (owner or editable link, open trip). New people can be put in a family.
// canManage (owner, open trip): remove people and change an existing person's family.
export default function People({ people, expenses, canAdd = true, canManage, onAdd, onRemove, onSetFamily }) {
  const confirm = useConfirm();
  const toast = useToast();
  const listId = useId();
  const [name, setName] = useState("");
  const [family, setFamily] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingFamily, setEditingFamily] = useState(null); // person id
  const totals = computeTotals(people, spendingOnly(expenses));
  const familyTotals = computeFamilyTotals(people, totals);
  const fam = familyIndex(people);
  const names = familyNames(people);
  const byId = new Map(people.map((p) => [p.id, p]));

  async function submit(ev) {
    ev.preventDefault();
    setError("");
    const n = name.trim();
    if (!n) return;
    if (people.some((p) => p.name.toLowerCase() === n.toLowerCase())) return setError(`"${n}" is already in this trip.`);
    setBusy(true);
    try {
      await onAdd(n, matchFamily(family, names) || null);
      setName(""); // the family is kept, so the next member of the same family is quick to add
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

  const personRow = (p, inFamily) => {
    const t = totals[p.id];
    const editing = canManage && onSetFamily && editingFamily === p.id;
    return (
      <li key={p.id} className={`person-row ${inFamily ? "in-family" : ""}`}>
        <div className="person-main">
          <Avatar name={p.name} size={inFamily ? "" : "lg"} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="strong truncate">{p.name}</div>
            <div className="xs muted tabular">Paid {money(t.paid / 100)} · Share {money(t.share / 100)}</div>
          </div>
          {canManage && onSetFamily && (
            <button
              className="icon-btn" title={p.family ? "Change family" : "Add to a family"} aria-expanded={editing}
              aria-label={`Change ${p.name}'s family`} onClick={() => setEditingFamily(editing ? null : p.id)}
            >
              <Icon name="users" size={16} />
            </button>
          )}
          {canManage && (
            <button className="icon-btn danger" title={`Remove ${p.name}`} aria-label={`Remove ${p.name}`} onClick={() => remove(p)}>
              <Icon name="x" size={16} />
            </button>
          )}
        </div>
        {editing && <FamilyEditor person={p} listId={listId} names={names} onSave={onSetFamily} onClose={() => setEditingFamily(null)} />}
      </li>
    );
  };

  return (
    <div className="card card-flush">
      <div className="list-head">
        <div>
          <h2>Participants</h2>
          <p className="muted small">
            {headcount(people.length)} on this trip
            {fam.hasFamilies ? ` · ${fam.groups.length} ${fam.groups.length === 1 ? "family" : "families"}. Expenses are split per head; balances are per family.` : ""}
          </p>
        </div>
        {canAdd && (
          <form onSubmit={submit} className="people-add">
            <input aria-label="Person's name" placeholder="Add a person (e.g. your name)" maxLength={40} value={name} onChange={(e) => { setName(e.target.value); setError(""); }} />
            <input aria-label="Family (optional)" placeholder="Family (optional)" list={listId} maxLength={40} value={family} onChange={(e) => { setFamily(e.target.value); setError(""); }} />
            <button className="btn btn-secondary" disabled={busy || !name.trim()}><Icon name="userPlus" size={16} /> Add</button>
          </form>
        )}
      </div>
      <datalist id={listId}>{names.map((n) => <option key={n} value={n} />)}</datalist>
      {error && <div style={{ padding: "var(--space-3) var(--space-5) 0" }}><div className="alert alert-error" role="alert"><Icon name="alert" /><div className="alert-body">{error}</div></div></div>}
      {people.length ? (
        <ul className="people-list">
          {fam.groups.map((g) => {
            if (!g.isFamily) return personRow(byId.get(g.memberIds[0]), false);
            const t = familyTotals[g.key];
            return (
              <li key={g.key} className="family-group">
                <div className="family-head">
                  <Avatar name={g.name} size="lg" />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="strong truncate">{familyLabel(g)} <span className="muted small">· {headcount(g.size)}</span></div>
                    <div className="xs muted tabular">Paid {money(t.paid / 100)} · Share {money(t.share / 100)}</div>
                  </div>
                </div>
                <ul className="people-list family-members" aria-label={`${familyLabel(g)} members`}>
                  {g.memberIds.map((id) => personRow(byId.get(id), true))}
                </ul>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState icon="users" title="No one here yet">
          {canAdd ? "Add everyone who shares expenses on this trip. Put family members under the same family name." : "The trip owner hasn't added anyone yet."}
        </EmptyState>
      )}
    </div>
  );
}
