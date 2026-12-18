"use client";

import { useEffect, useRef, useState } from "react";
import { hasAtMost2Decimals, money, todayISO, toCents } from "@/lib/format";
import { CATEGORIES, normCategory } from "@/lib/categories";
import Icon from "./ui/Icon";
import { Avatar, EmptyState, Field } from "./ui/Primitives";
import { familyIndex } from "./families";
import { allocate, equalParts, splitModeOf } from "@/lib/split";

const MODES = [
  { key: "equal", label: "Equally", hint: "Everyone selected pays the same share." },
  { key: "shares", label: "Shares", hint: "Give each person a number of shares, e.g. 2 for a couple and 1 for a single." },
  { key: "percent", label: "%", title: "Percentages", hint: "Give each person a percentage; together they make 100%." },
  { key: "exact", label: "Amounts", title: "Exact amounts", hint: "Enter how much each person owes." },
];
const weightStrings = (e, mode) =>
  splitModeOf(e) === mode && e.splitWeights ? Object.fromEntries(Object.entries(e.splitWeights).map(([id, w]) => [id, String(w)])) : {};

// `initial` (an existing expense) switches the form to edit mode: fields are pre-filled.
// Splits: equally among selected people, by shares (2:1…), by percentage, or by exact amounts.
// Shares and percentages are turned into exact amounts here (see lib/split.js); the weights are
// saved too so the expense can be edited the same way.
// onDirtyChange(bool) reports unsaved changes, so closing the form by mistake can ask first.
export default function ExpenseForm({ people, onSubmit, initial = null, onCancel, onDirtyChange }) {
  const editing = Boolean(initial);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [amount, setAmount] = useState(initial ? initial.amount.toFixed(2) : "");
  const [paidBy, setPaidBy] = useState(initial?.paidBy ?? "");
  const [date, setDate] = useState(initial?.date ?? todayISO);
  const [category, setCategory] = useState(normCategory(initial?.category) ?? ""); // "" = no category
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [mode, setMode] = useState(() => splitModeOf(initial));
  // Add mode tracks who is left out (everyone, including people added later, is in by default).
  // Edit mode tracks who is in, so people added while the form is open aren't silently added to the split.
  const [picked, setPicked] = useState(() => new Set(initial ? initial.splitAmong : []));
  const isOn = (id) => (editing ? picked.has(id) : !picked.has(id));
  const [shares, setShares] = useState(() =>
    splitModeOf(initial) === "exact" ? Object.fromEntries(Object.entries(initial.shares).map(([id, v]) => [id, v.toFixed(2)])) : {},
  );
  // Typed shares and percentages, per person. A blank share counts as 1; a blank percentage as 0.
  const [weights, setWeights] = useState(() => ({ shares: weightStrings(initial, "shares"), percent: weightStrings(initial, "percent") }));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false); // blocks a double click before the button re-renders as disabled

  const snapshot = JSON.stringify([description, amount, paidBy, date, category, notes, mode, [...picked].sort(), shares, weights]);
  const pristine = useRef(snapshot);
  const dirty = snapshot !== pristine.current;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  if (!people.length) {
    return <EmptyState icon="users" title="Add people first">Add everyone on the trip, then you can record expenses.</EmptyState>;
  }

  const payer = people.some((p) => p.id === paidBy) ? paidBy : people[0].id;
  const selected = people.filter((p) => isOn(p.id)).map((p) => p.id);
  const totalCents = toCents(amount);
  const assigned = selected.reduce((s, id) => s + toCents(shares[id]), 0);
  const left = totalCents - assigned;

  const weighted = mode === "shares" || mode === "percent";
  const rawWeight = (id) => weights[mode]?.[id] ?? "";
  const weightOf = (id) => {
    const v = String(rawWeight(id)).trim();
    if (mode === "shares" && v === "") return 1;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const inSplit = weighted ? selected.filter((id) => weightOf(id) > 0) : selected;
  const parts = weighted ? allocate(totalCents, inSplit.map(weightOf)) : equalParts(totalCents, selected.length);
  const partOf = Object.fromEntries((weighted ? inSplit : selected).map((id, i) => [id, parts[i]]));
  const pctLeft = 10000 - selected.reduce((s, id) => s + toCents(weightOf(id)), 0); // hundredths of a percent
  const setWeight = (id, v) => { setWeights((w) => ({ ...w, [mode]: { ...w[mode], [id]: v } })); clear("split"); };

  function pickMode(m) {
    // Carry the current split over so switching modes doesn't start from scratch.
    if (m === "exact" && mode !== "exact" && totalCents > 0 && !selected.some((id) => shares[id])) {
      setShares(Object.fromEntries(Object.entries(partOf).map(([id, c]) => [id, (c / 100).toFixed(2)])));
    }
    if (m === "percent" && !Object.keys(weights.percent).length && selected.length) {
      const pcts = allocate(10000, selected.map(() => 1));
      setWeights((w) => ({ ...w, percent: Object.fromEntries(selected.map((id, i) => [id, String(pcts[i] / 100)])) }));
    }
    setMode(m);
    clear("split");
  }

  const fam = familyIndex(people);
  const families = fam.groups.filter((g) => g.isFamily);
  const clear = (k) => errors[k] && setErrors((e) => ({ ...e, [k]: undefined }));

  function toggle(id) {
    const next = new Set(picked);
    next.has(id) ? next.delete(id) : next.add(id);
    setPicked(next);
    clear("split");
  }

  // Selects or deselects every member of a family at once (the split itself stays per person).
  function toggleFamily(g) {
    const allOn = g.memberIds.every(isOn);
    const next = new Set(picked);
    // In add mode `picked` holds who is left out; in edit mode who is in.
    g.memberIds.forEach((id) => ((allOn === editing) ? next.delete(id) : next.add(id)));
    setPicked(next);
    clear("split");
  }

  function toggleAll() {
    const allOn = selected.length === people.length;
    setPicked(allOn === editing ? new Set() : new Set(people.map((p) => p.id)));
    clear("split");
  }

  async function submit(ev) {
    ev.preventDefault();
    const desc = description.trim();
    const errs = {};
    if (!desc) errs.description = "Enter a description.";
    if (!hasAtMost2Decimals(amount)) errs.amount = "Use at most 2 decimals.";
    else if (!(totalCents > 0)) errs.amount = "Enter a valid amount.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || Number.isNaN(Date.parse(date))) errs.date = "Enter a valid date.";
    const badShare = mode === "exact" && people.find((p) => selected.includes(p.id) && !hasAtMost2Decimals(shares[p.id]));
    const badWeight = weighted && people.find((p) => {
      if (!selected.includes(p.id)) return false;
      const v = String(rawWeight(p.id)).trim();
      if (v === "") return false;
      const n = Number(v);
      return !Number.isFinite(n) || n < 0 || !hasAtMost2Decimals(v) || (mode === "percent" ? n > 100 : n > 1000000);
    });
    const tooSmall = weighted && totalCents > 0 && inSplit.find((id) => !(partOf[id] > 0));
    if (!selected.length) errs.split = "Select at least one person to split with.";
    else if (badShare) errs.split = `${badShare.name}'s amount: use at most 2 decimals.`;
    else if (badWeight) errs.split = `${badWeight.name}'s ${mode === "percent" ? "percentage" : "shares"}: enter a number${mode === "percent" ? " from 0 to 100" : ""} with at most 2 decimals.`;
    else if (weighted && !inSplit.length) errs.split = `Give at least one person ${mode === "percent" ? "a percentage" : "a share"}.`;
    else if (mode === "percent" && pctLeft !== 0) errs.split = `Percentages must add up to 100% (${pctLeft > 0 ? `${pctLeft / 100}% left` : `${-pctLeft / 100}% over`}).`;
    else if (tooSmall) errs.split = `${people.find((p) => p.id === tooSmall).name}'s part rounds to nothing; give them more or leave them out.`;
    else if (mode === "exact" && totalCents > 0 && left !== 0) {
      errs.split = `Individual amounts (${money(assigned / 100)}) must add up to the total (${money(totalCents / 100)}).`;
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;

    let splitAmong = selected;
    let shareMap = null;
    let splitWeights = null;
    if (weighted) {
      shareMap = Object.fromEntries(inSplit.map((id) => [id, partOf[id] / 100]));
      splitWeights = Object.fromEntries(inSplit.map((id) => [id, Math.round(weightOf(id) * 100) / 100]));
      splitAmong = inSplit;
    } else if (mode === "exact") {
      shareMap = {};
      selected.forEach((id) => {
        const c = toCents(shares[id]);
        if (c > 0) shareMap[id] = c / 100;
      });
      splitAmong = Object.keys(shareMap);
    }

    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await onSubmit({ description: desc, amount: totalCents / 100, paidBy: payer, date, splitAmong, shares: shareMap, splitMode: mode, splitWeights, category: category || null, notes: notes.trim() });
      if (!editing) {
        setDescription("");
        setAmount("");
        setCategory("");
        setNotes("");
        setShares({});
      }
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
        <div className="eyebrow">Details</div>
        <div className="grid-2">
          <Field label="Description" className="span-2" error={errors.description}>
            <input
              data-autofocus placeholder="e.g. Dinner at the beach" maxLength={80} value={description}
              aria-invalid={Boolean(errors.description)} onChange={(e) => { setDescription(e.target.value); clear("description"); }}
            />
          </Field>
          <Field label="Amount" error={errors.amount}>
            <div className="input-group">
              <span className="prefix" aria-hidden="true">₹</span>
              <input
                type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={amount}
                aria-invalid={Boolean(errors.amount)} onChange={(e) => { setAmount(e.target.value); clear("amount"); clear("split"); }}
              />
            </div>
          </Field>
          <Field label="Date" error={errors.date}>
            <input type="date" required value={date} aria-invalid={Boolean(errors.date)} onChange={(e) => { setDate(e.target.value); clear("date"); }} />
          </Field>
          <Field label="Paid by">
            <select value={payer} onChange={(e) => setPaidBy(e.target.value)}>
              {fam.hasFamilies
                ? fam.groups.map((g) => g.isFamily ? (
                  <optgroup key={g.key} label={fam.labelOfKey(g.key)}>
                    {g.memberIds.map((id) => <option key={id} value={id}>{people.find((p) => p.id === id).name}</option>)}
                  </optgroup>
                ) : <option key={g.key} value={g.memberIds[0]}>{g.name}</option>)
                : people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Category" hint="Optional">
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">No category</option>
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Notes" hint="Optional" className="span-2">
            <textarea rows={2} maxLength={500} placeholder="Anything to remember, e.g. bill number or what was included" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </div>

      <div className="form-section">
        <div className="row between wrap">
          <div>
            <div className="eyebrow">Split between</div>
            <div className="xs muted" style={{ marginTop: 2 }}>{MODES.find((m) => m.key === mode).hint}</div>
          </div>
          <div className="segmented small" role="group" aria-label="Split method">
            {MODES.map((m) => (
              <button key={m.key} type="button" aria-pressed={mode === m.key} className={mode === m.key ? "active" : ""} title={m.title || m.label} aria-label={m.title || m.label} onClick={() => pickMode(m.key)}>{m.label}</button>
            ))}
          </div>
        </div>

        {families.length > 0 && (
          <div className="family-toggles" role="group" aria-label="Select by family">
            {families.map((g) => {
              const on = g.memberIds.filter(isOn).length;
              const state = on === g.size ? "all" : on ? "some" : "none";
              return (
                <button
                  key={g.key} type="button" className={`family-chip ${state}`} aria-pressed={state === "all" ? true : state === "some" ? "mixed" : false}
                  title={`${state === "all" ? "Deselect" : "Select"} everyone in ${fam.labelOfKey(g.key)}`} onClick={() => toggleFamily(g)}
                >
                  <Icon name={state === "all" ? "check" : "users"} size={12} /> {g.name} ({g.size})
                </button>
              );
            })}
          </div>
        )}
        <div className="split-list">
          {people.map((p) => {
            const on = isOn(p.id);
            // Until percentages add up to 100, show each one's plain share of the total (not rescaled).
            const cents = mode === "percent" && pctLeft !== 0 ? Math.round((totalCents * weightOf(p.id)) / 100) : partOf[p.id];
            const part = on && totalCents > 0 && cents > 0 ? money(cents / 100) : null;
            return (
              <div key={p.id} className={`split-row ${on ? "" : "off"}`}>
                <label className="check">
                  <input type="checkbox" checked={on} onChange={() => toggle(p.id)} />
                  <Avatar name={p.name} size="sm" />
                  <span>{p.name}</span>
                  {fam.groupOf(p.id)?.isFamily && <small className="family-tag">{fam.groupOf(p.id).name}</small>}
                </label>
                {mode === "exact" ? (
                  <input
                    type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" disabled={!on}
                    aria-label={`${p.name}'s share`} value={on ? shares[p.id] ?? "" : ""}
                    onChange={(e) => { setShares({ ...shares, [p.id]: e.target.value }); clear("split"); }}
                  />
                ) : weighted ? (
                  <span className="split-weight">
                    <span className="muted xs tabular">{part ? `= ${part}` : ""}</span>
                    <span className="input-group">
                      <input
                        type="number" inputMode="decimal" min="0" step={mode === "percent" ? "0.01" : "0.5"} max={mode === "percent" ? 100 : undefined}
                        placeholder={mode === "shares" ? "1" : "0"} disabled={!on} aria-label={`${p.name}'s ${mode === "percent" ? "percentage" : "shares"}`}
                        value={on ? rawWeight(p.id) : ""} onChange={(e) => setWeight(p.id, e.target.value)}
                      />
                      {mode === "percent" && <span className="suffix" aria-hidden="true">%</span>}
                    </span>
                  </span>
                ) : (
                  <span className="muted small tabular">{part ? `= ${part}` : ""}</span>
                )}
              </div>
            );
          })}
        </div>
        <div className="split-summary">
          <button type="button" className="btn-link small" onClick={toggleAll}>
            {selected.length === people.length ? "Deselect all" : "Select all"}
          </button>
          {mode === "exact" && totalCents > 0 ? (
            <span className={left === 0 ? "text-pos" : "text-neg"}>
              {left === 0 ? "✓ Adds up" : left > 0 ? `${money(left / 100)} left` : `${money(-left / 100)} over`}
            </span>
          ) : mode === "percent" ? (
            <span className={pctLeft === 0 ? "text-pos" : "text-neg"}>
              {pctLeft === 0 ? "✓ 100%" : pctLeft > 0 ? `${pctLeft / 100}% left` : `${-pctLeft / 100}% over`}
            </span>
          ) : mode === "shares" ? (
            <span className="muted">{inSplit.reduce((s, id) => s + weightOf(id), 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })} shares among {inSplit.length}</span>
          ) : (
            <span className="muted">{selected.length} of {people.length} selected</span>
          )}
        </div>
        {errors.split && <span className="field-error" role="alert"><Icon name="alert" size={12} />{errors.split}</span>}
      </div>

      {errors.form && <div className="alert alert-error" role="alert" style={{ marginTop: "var(--space-4)" }}><Icon name="alert" /><div className="alert-body">{errors.form}</div></div>}
      <div className="modal-foot">
        {onCancel && <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>}
        <button className="btn btn-primary" disabled={busy}>
          {busy && <span className="spinner" />}
          {editing ? (busy ? "Saving…" : "Save changes") : (busy ? "Adding…" : "Add expense")}
        </button>
      </div>
    </form>
  );
}
