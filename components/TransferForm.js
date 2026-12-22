"use client";

import { useEffect, useRef, useState } from "react";
import { hasAtMost2Decimals, todayISO, toCents } from "@/lib/format";
import { useCurrency } from "@/lib/useMoney";
import { currencySymbol } from "@/lib/currency";
import Icon from "./ui/Icon";
import { Field } from "./ui/Primitives";
import { familyIndex } from "./families";
import DateInput from "./ui/DateInput";

// Money one person gave another: a loan, an advance, cash handed over or paying someone back.
// It moves the balance between the two people and isn't counted as spending.
// `initial` (an existing transfer) switches to edit mode. onSubmit gets { from, to, amount, date, description, notes }.
export default function TransferForm({ people, onSubmit, initial = null, onCancel, onDirtyChange }) {
  const sym = currencySymbol(useCurrency());
  const editing = Boolean(initial);
  const [from, setFrom] = useState(initial?.paidBy ?? "");
  const [to, setTo] = useState(initial?.splitAmong?.[0] ?? "");
  const [amount, setAmount] = useState(initial ? initial.amount.toFixed(2) : "");
  const [date, setDate] = useState(initial?.date ?? todayISO);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  const snapshot = JSON.stringify([from, to, amount, date, description, notes]);
  const pristine = useRef(snapshot);
  const dirty = snapshot !== pristine.current;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const fam = familyIndex(people);
  const clear = (k) => errors[k] && setErrors((e) => ({ ...e, [k]: undefined }));
  const exists = (id) => people.some((p) => p.id === id);
  const fromId = exists(from) ? from : "";
  const toId = exists(to) ? to : "";
  const sameFamily = fromId && toId && fromId !== toId && fam.groupOf(fromId)?.isFamily && fam.groupOf(fromId) === fam.groupOf(toId);

  if (people.length < 2) {
    return <p className="muted small">Add at least two people to record money given between them.</p>;
  }

  const options = (exclude) => (fam.hasFamilies
    ? fam.groups.map((g) => g.isFamily ? (
      <optgroup key={g.key} label={fam.labelOfKey(g.key)}>
        {g.memberIds.map((id) => <option key={id} value={id} disabled={id === exclude}>{people.find((p) => p.id === id).name}</option>)}
      </optgroup>
    ) : <option key={g.key} value={g.memberIds[0]} disabled={g.memberIds[0] === exclude}>{g.name}</option>)
    : people.map((p) => <option key={p.id} value={p.id} disabled={p.id === exclude}>{p.name}</option>));

  async function submit(ev) {
    ev.preventDefault();
    const errs = {};
    if (!fromId) errs.from = "Choose who gave the money.";
    if (!toId) errs.to = "Choose who got it.";
    else if (toId === fromId) errs.to = "Choose someone other than the giver.";
    if (!hasAtMost2Decimals(amount)) errs.amount = "Use at most 2 decimals.";
    else if (!(toCents(amount) > 0)) errs.amount = "Enter a valid amount.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || Number.isNaN(Date.parse(date))) errs.date = "Enter a valid date (dd/mm/yyyy).";
    setErrors(errs);
    if (Object.keys(errs).length || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await onSubmit({ from: fromId, to: toId, amount: toCents(amount) / 100, date, description: description.trim(), notes: notes.trim() });
    } catch (e) {
      setErrors({ form: e.message });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="form-section">
        <div className="alert alert-info" style={{ marginBottom: "var(--space-4)" }}>
          <Icon name="info" />
          <div className="alert-body small">For a loan, an advance or cash handed to a friend. It changes who owes whom, but isn&apos;t counted as spending.</div>
        </div>
        <div className="grid-2">
          <Field label="From (gave the money)" error={errors.from}>
            <select data-autofocus value={fromId} aria-invalid={Boolean(errors.from)} onChange={(e) => { setFrom(e.target.value); clear("from"); clear("to"); }}>
              <option value="" disabled>Choose a person</option>
              {options(null)}
            </select>
          </Field>
          <Field label="To (got the money)" error={errors.to}>
            <select value={toId} aria-invalid={Boolean(errors.to)} onChange={(e) => { setTo(e.target.value); clear("to"); }}>
              <option value="" disabled>Choose a person</option>
              {options(fromId)}
            </select>
          </Field>
          <Field label="Amount" error={errors.amount}>
            <div className="input-group">
              <span className="prefix" aria-hidden="true">{sym}</span>
              <input
                type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={amount} aria-label="Amount"
                style={sym.length > 1 ? { paddingLeft: `calc(${sym.length}ch + 1.5rem)` } : undefined}
                aria-invalid={Boolean(errors.amount)} onChange={(e) => { setAmount(e.target.value); clear("amount"); }}
              />
            </div>
          </Field>
          <Field label="Date" error={errors.date}>
            <DateInput required value={date} invalid={Boolean(errors.date)} onChange={(v) => { setDate(v); clear("date"); }} />
          </Field>
          <Field label="What for" hint="Optional" className="span-2">
            <input placeholder="e.g. Cash for fuel, loan" maxLength={80} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Notes" hint="Optional" className="span-2">
            <textarea rows={2} maxLength={500} placeholder="e.g. UPI reference or when it'll be returned" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
        {sameFamily && (
          <p className="xs muted" style={{ marginTop: "var(--space-2)" }}>
            <Icon name="info" size={11} /> Both are in {fam.labelOfKey(fam.groupOf(fromId).key)}, so family balances won&apos;t change.
          </p>
        )}
      </div>

      {errors.form && <div className="alert alert-error" role="alert" style={{ marginTop: "var(--space-4)" }}><Icon name="alert" /><div className="alert-body">{errors.form}</div></div>}
      <div className="modal-foot">
        {onCancel && <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>}
        <button className="btn btn-primary" disabled={busy}>
          {busy && <span className="spinner" />}
          {editing ? (busy ? "Saving…" : "Save changes") : (busy ? "Saving…" : "Record money given")}
        </button>
      </div>
    </form>
  );
}
