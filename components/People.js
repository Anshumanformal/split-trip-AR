"use client";

import { useRef, useState } from "react";
import { computeFamilyTotals, computeTotals, normFamily, spendingOnly } from "@/lib/calc";
import { useMoney } from "@/lib/useMoney";
import Icon from "./ui/Icon";
import { useConfirm } from "./ui/Confirm";
import { useToast } from "./ui/Toast";
import { Avatar, EmptyState } from "./ui/Primitives";
import { familyIndex, familyLabel, familyNames, headcount } from "./families";
import FamilyPicker, { resolveFamily } from "./FamilyPicker";
import { normUpi, upiError } from "@/lib/upi";
import ContactPicker from "./ContactPicker";

// Inline editor for a person's UPI ID (where they receive settle-up payments).
// canClear (owner): an empty value removes the saved UPI ID.
function UpiEditor({ person, canClear, onSave, onClose }) {
  const [value, setValue] = useState(person.upiId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(ev) {
    ev.preventDefault();
    const v = normUpi(value);
    const err = v || !canClear ? upiError(v) : "";
    if (err) return setError(err);
    if (v === (person.upiId ?? "")) return onClose();
    setBusy(true);
    setError("");
    try {
      await onSave(person.id, v || null);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <form className="family-editor" onSubmit={submit} noValidate>
      <input
        autoFocus type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={100}
        placeholder={canClear ? "UPI ID, e.g. name@okaxis (empty = none)" : "UPI ID, e.g. name@okaxis"}
        aria-label={`${person.name}'s UPI ID`} value={value} aria-invalid={Boolean(error)}
        onChange={(e) => { setValue(e.target.value); setError(""); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}
      />
      <div className="row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-secondary btn-sm" disabled={busy}>{busy && <span className="spinner" />} Save</button>
      </div>
      {error && <span className="field-error" role="alert"><Icon name="alert" size={12} />{error}</span>}
      <span className="xs muted" style={{ flexBasis: "100%" }}>Used for the Pay button in Settle up. Anyone who can view this trip can see it.</span>
    </form>
  );
}

// Owner only: inline editor to move a person into a family, or out of it (empty = no family).
function FamilyEditor({ person, names, onSave, onClose }) {
  const [value, setValue] = useState({ text: normFamily(person.family), createNew: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  async function submit(ev) {
    ev.preventDefault();
    const r = resolveFamily(value, names);
    if (r.error) {
      setError(r.error);
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSave(person.id, r.family);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <form className="family-editor" onSubmit={submit} noValidate>
      <FamilyPicker
        autoFocus className="grow" inputRef={inputRef} names={names} placeholder="Select or create a family (empty = none)"
        aria-label={`${person.name}'s family`} value={value}
        onChange={(v) => { setValue(v); setError(""); }} onEscape={onClose}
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
// canEditUpi (owner or editable link, open trip): add UPI IDs; only the owner (canManage) can change or remove one.
// onAddMany (owner, open trip): add several people picked from My people.
export default function People({ people, expenses, canAdd = true, canManage, onAdd, onAddMany, onRemove, onSetFamily, canEditUpi, onSetUpi }) {
  const money = useMoney();
  const confirm = useConfirm();
  const toast = useToast();
  const [name, setName] = useState("");
  const [family, setFamily] = useState({ text: "", createNew: false });
  const familyRef = useRef(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingFamily, setEditingFamily] = useState(null); // person id
  const [editingUpi, setEditingUpi] = useState(null); // person id
  const [picking, setPicking] = useState(false);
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
    const r = resolveFamily(family, names);
    if (r.error) {
      setError(r.error);
      familyRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await onAdd(n, r.family);
      setName("");
      // The family is kept (as the saved spelling), so the next member of the same family is quick to add.
      setFamily({ text: r.family ?? "", createNew: false });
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
    const upiAllowed = canEditUpi && onSetUpi && (canManage || !p.upiId);
    const editingThisUpi = upiAllowed && editingUpi === p.id;
    return (
      <li key={p.id} className={`person-row ${inFamily ? "in-family" : ""}`}>
        <div className="person-main">
          <Avatar name={p.name} size={inFamily ? "" : "lg"} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="strong truncate">{p.name}</div>
            <div className="xs muted tabular">Paid {money(t.paid / 100)} · Share {money(t.share / 100)}</div>
            {p.upiId && <div className="xs muted truncate person-upi"><Icon name="wallet" size={11} /> {p.upiId}</div>}
          </div>
          {upiAllowed && (
            <button
              className="icon-btn" title={p.upiId ? "Change UPI ID" : "Add UPI ID"} aria-expanded={editingThisUpi}
              aria-label={`${p.upiId ? "Change" : "Add"} ${p.name}'s UPI ID`}
              onClick={() => { setEditingFamily(null); setEditingUpi(editingThisUpi ? null : p.id); }}
            >
              <Icon name="wallet" size={16} />
            </button>
          )}
          {canManage && onSetFamily && (
            <button
              className="icon-btn" title={p.family ? "Change family" : "Add to a family"} aria-expanded={editing}
              aria-label={`Change ${p.name}'s family`} onClick={() => { setEditingUpi(null); setEditingFamily(editing ? null : p.id); }}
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
        {editing && <FamilyEditor person={p} names={names} onSave={onSetFamily} onClose={() => setEditingFamily(null)} />}
        {editingThisUpi && <UpiEditor person={p} canClear={canManage} onSave={onSetUpi} onClose={() => setEditingUpi(null)} />}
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
          <div className="people-head-actions">
            {onAddMany && (
              <button type="button" className="btn btn-primary" onClick={() => setPicking(true)}>
                <Icon name="users" size={16} /> Add from My people
              </button>
            )}
            <form onSubmit={submit} className="people-add">
              <input aria-label="Person's name" placeholder={onAddMany ? "Or type a new name" : "Add a person (e.g. your name)"} maxLength={40} value={name} onChange={(e) => { setName(e.target.value); setError(""); }} />
              <FamilyPicker aria-label="Family (optional)" placeholder="Family: select or create (optional)" inputRef={familyRef} names={names} value={family} onChange={(v) => { setFamily(v); setError(""); }} />
              <button className="btn btn-secondary" disabled={busy || !name.trim()}><Icon name="userPlus" size={16} /> Add</button>
            </form>
          </div>
        )}
      </div>
      {picking && <ContactPicker people={people} onAdd={onAddMany} onClose={() => setPicking(false)} />}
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
          {canAdd ? (onAddMany ? "Pick people from My people, or type a new name. Put family members under the same family name." : "Add everyone who shares expenses on this trip. Put family members under the same family name.") : "The trip owner hasn't added anyone yet."}
        </EmptyState>
      )}
    </div>
  );
}
