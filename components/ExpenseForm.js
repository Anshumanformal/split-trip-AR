"use client";

import { useEffect, useRef, useState } from "react";
import { hasAtMost2Decimals, money as formatMoney, prettyDate, todayISO, toCents } from "@/lib/format";
import { useCurrency, useMoney } from "@/lib/useMoney";
import { CURRENCIES, currencyName, currencySymbol, fetchRate, hasLiveRates, roundRate } from "@/lib/currency";
import { CATEGORIES, normCategory } from "@/lib/categories";
import Icon from "./ui/Icon";
import { Avatar, EmptyState, Field } from "./ui/Primitives";
import { familyIndex } from "./families";
import { allocate, equalParts, splitModeOf } from "@/lib/split";
import DateInput from "./ui/DateInput";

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
// defaultSplit (the trip's default, { mode, weights }) pre-fills the split of a new expense.
// tripId (add mode) remembers the last payer per trip in localStorage.
// onSubmit(expense, { keepOpen }) — keepOpen is true for "Save & add another".
const lastPayerKey = (tripId) => `splittripar.lastPayer.${tripId}`;
function readLastPayer(tripId) {
  try { return tripId ? localStorage.getItem(lastPayerKey(tripId)) || "" : ""; } catch { return ""; }
}

export default function ExpenseForm({ people, onSubmit, initial = null, onCancel, onDirtyChange, defaultSplit = null, tripId = null }) {
  const money = useMoney();
  const tripCurrency = useCurrency();
  const editing = Boolean(initial);
  const [description, setDescription] = useState(initial?.description ?? "");
  // Paid in another currency: the amount (and exact split amounts) are typed in that currency and
  // converted with the exchange rate (fetched from Frankfurter when available, always editable).
  const [cur, setCur] = useState(initial?.originalCurrency || tripCurrency);
  const [amount, setAmount] = useState(initial ? (initial.originalCurrency ? initial.originalAmount : initial.amount).toFixed(2) : "");
  const [rate, setRate] = useState(initial?.conversionRate ? String(initial.conversionRate) : "");
  const [rateInfo, setRateInfo] = useState(null); // { state: "loading" | "ok" | "error" | "manual", date }
  const rateReq = useRef(null);
  const [paidBy, setPaidBy] = useState(() => initial?.paidBy ?? readLastPayer(tripId));
  const amountRef = useRef(null);
  const repristine = useRef(false); // after "Save & add another", the kept values become the new baseline
  const [date, setDate] = useState(initial?.date ?? todayISO);
  const [category, setCategory] = useState(normCategory(initial?.category) ?? ""); // "" = no category
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const preset = !initial && (defaultSplit?.mode === "shares" || defaultSplit?.mode === "percent") ? defaultSplit : null;
  const [mode, setMode] = useState(() => (preset ? preset.mode : splitModeOf(initial)));
  // Add mode tracks who is left out (everyone, including people added later, is in by default).
  // Edit mode tracks who is in, so people added while the form is open aren't silently added to the split.
  const [picked, setPicked] = useState(() => new Set(initial ? initial.splitAmong : []));
  const isOn = (id) => (editing ? picked.has(id) : !picked.has(id));
  // Exact amounts, typed in the currency paid in (for another currency they're saved as split weights).
  const [shares, setShares] = useState(() => {
    if (splitModeOf(initial) !== "exact") return {};
    const src = initial.originalCurrency && initial.splitWeights ? initial.splitWeights : initial.shares;
    return Object.fromEntries(Object.entries(src).map(([id, v]) => [id, Number(v).toFixed(2)]));
  });
  // Typed shares and percentages, per person. A blank share counts as 1; a blank percentage as 0.
  const [weights, setWeights] = useState(() => {
    const w = { shares: weightStrings(initial, "shares"), percent: weightStrings(initial, "percent") };
    if (preset) w[preset.mode] = Object.fromEntries(Object.entries(preset.weights || {}).map(([id, v]) => [id, String(v)]));
    return w;
  });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false); // blocks a double click before the button re-renders as disabled

  const snapshot = JSON.stringify([description, cur, amount, rate, paidBy, date, category, notes, mode, [...picked].sort(), shares, weights]);
  const pristine = useRef(snapshot);
  if (repristine.current) { pristine.current = snapshot; repristine.current = false; }
  const dirty = snapshot !== pristine.current;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => rateReq.current?.abort(), []);

  // Looks up the rate for paying in `c` on day `d`. A typed rate is replaced only by a successful lookup.
  async function lookupRate(c, d) {
    rateReq.current?.abort();
    if (c === tripCurrency || !hasLiveRates(c, tripCurrency)) {
      setRateInfo(c === tripCurrency ? null : { state: "manual" });
      return;
    }
    const ctrl = new AbortController();
    rateReq.current = ctrl;
    setRateInfo({ state: "loading" });
    try {
      const r = await fetchRate(c, tripCurrency, d, { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setRate(String(roundRate(r.rate)));
      setRateInfo({ state: "ok", date: r.date });
      setErrors((e) => ({ ...e, rate: undefined }));
    } catch {
      if (!ctrl.signal.aborted) setRateInfo({ state: "error" });
    }
  }

  if (!people.length) {
    return <EmptyState icon="users" title="Add people first">Add everyone on the trip, then you can record expenses.</EmptyState>;
  }

  const payer = people.some((p) => p.id === paidBy) ? paidBy : people[0].id;
  const selected = people.filter((p) => isOn(p.id)).map((p) => p.id);
  const foreign = cur !== tripCurrency;
  const moneyIn = (n) => formatMoney(n, cur); // in the currency paid in
  const typedCents = toCents(amount);
  const rateNum = roundRate(Number(rate));
  const rateOk = !foreign || (String(rate).trim() !== "" && Number.isFinite(rateNum) && rateNum > 0 && rateNum <= 1000000);
  // Always in the trip's currency.
  const totalCents = foreign ? (rateOk ? Math.round(typedCents * rateNum) : 0) : typedCents;
  const assigned = selected.reduce((s, id) => s + toCents(shares[id]), 0);
  const left = typedCents - assigned; // exact amounts are typed in the currency paid in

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
    if (m === "exact" && mode !== "exact" && typedCents > 0 && !selected.some((id) => shares[id])) {
      const ids = weighted ? inSplit : selected;
      const typedParts = weighted ? allocate(typedCents, ids.map(weightOf)) : equalParts(typedCents, ids.length);
      setShares(Object.fromEntries(ids.map((id, i) => [id, (typedParts[i] / 100).toFixed(2)])));
    }
    if (m === "percent" && !Object.keys(weights.percent).length && selected.length) {
      const pcts = allocate(10000, selected.map(() => 1));
      setWeights((w) => ({ ...w, percent: Object.fromEntries(selected.map((id, i) => [id, String(pcts[i] / 100)])) }));
    }
    setMode(m);
    clear("split");
  }

  const sym = currencySymbol(cur);
  const fam = familyIndex(people);
  const families = fam.groups.filter((g) => g.isFamily);
  const clear = (k) => errors[k] && setErrors((e) => ({ ...e, [k]: undefined }));

  function pickCurrency(c) {
    setCur(c);
    clear("amount");
    clear("rate");
    clear("split");
    if (c === tripCurrency) setRate("");
    lookupRate(c, date);
  }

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

  async function submit(ev, another = false) {
    ev.preventDefault();
    const desc = description.trim();
    const errs = {};
    if (!desc) errs.description = "Enter a description.";
    if (!hasAtMost2Decimals(amount)) errs.amount = "Use at most 2 decimals.";
    else if (!(typedCents > 0)) errs.amount = "Enter a valid amount.";
    if (!rateOk) errs.rate = "Enter the exchange rate (a number above 0).";
    else if (foreign && typedCents > 0 && !(totalCents > 0)) errs.rate = `This is less than ${money(0.01)}; check the rate.`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || Number.isNaN(Date.parse(date))) errs.date = "Enter a valid date (dd/mm/yyyy).";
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
    else if (mode === "exact" && typedCents > 0 && left !== 0) {
      errs.split = `Individual amounts (${moneyIn(assigned / 100)}) must add up to the total (${moneyIn(typedCents / 100)}).`;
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
      const ids = selected.filter((id) => toCents(shares[id]) > 0);
      if (foreign) {
        // Typed in the currency paid in: convert in proportion, keeping the typed amounts as weights.
        const conv = allocate(totalCents, ids.map((id) => toCents(shares[id])));
        const zero = ids.find((id, i) => !(conv[i] > 0));
        if (zero) return setErrors({ split: `${people.find((p) => p.id === zero).name}'s part is less than ${money(0.01)} after converting.` });
        shareMap = Object.fromEntries(ids.map((id, i) => [id, conv[i] / 100]));
        splitWeights = Object.fromEntries(ids.map((id) => [id, toCents(shares[id]) / 100]));
      } else {
        shareMap = Object.fromEntries(ids.map((id) => [id, toCents(shares[id]) / 100]));
      }
      splitAmong = ids;
    }

    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await onSubmit({ description: desc, amount: totalCents / 100, paidBy: payer, date, splitAmong, shares: shareMap, splitMode: mode, splitWeights, category: category || null, notes: notes.trim(),
        originalAmount: foreign ? typedCents / 100 : null, originalCurrency: foreign ? cur : null, conversionRate: foreign ? rateNum : null,
      }, { keepOpen: another });
      if (!editing) {
        try { if (tripId) localStorage.setItem(lastPayerKey(tripId), payer); } catch { /* storage unavailable */ }
        setDescription("");
        setAmount("");
        setCategory("");
        setNotes("");
        setShares({});
        if (another) {
          // Keep payer, date, split and currency (and its rate); only the per-expense details are cleared.
          setPaidBy(payer);
          repristine.current = true;
          requestAnimationFrame(() => amountRef.current?.focus());
        } else {
          setCur(tripCurrency);
          setRate("");
          setRateInfo(null);
        }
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
          <Field label="Amount" error={errors.amount}>
            <div className="amount-input">
              <select className="currency-pick" aria-label="Currency paid in" title={currencyName(cur)} value={cur} onChange={(e) => pickCurrency(e.target.value)}>
                {!CURRENCIES.some((c) => c.code === cur) && <option value={cur}>{cur}</option>}
                {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </select>
              <div className="input-group">
                <span className="prefix" aria-hidden="true">{sym}</span>
                <input
                  type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={amount} aria-label="Amount"
                  ref={amountRef} data-autofocus={editing ? undefined : true}
                  style={sym.length > 1 ? { paddingLeft: `calc(${sym.length}ch + 1.5rem)` } : undefined}
                  aria-invalid={Boolean(errors.amount)} onChange={(e) => { setAmount(e.target.value); clear("amount"); clear("split"); }}
                />
              </div>
            </div>
          </Field>
          <Field label="Date" error={errors.date}>
            <DateInput required value={date} invalid={Boolean(errors.date)} onChange={(v) => {
              setDate(v); clear("date");
              if (foreign && /^\d{4}-\d{2}-\d{2}$/.test(v)) lookupRate(cur, v);
            }} />
          </Field>
          <Field label="Description" className="span-2" error={errors.description}>
            <input
              data-autofocus={editing ? true : undefined} placeholder="e.g. Dinner at the beach" maxLength={80} value={description}
              aria-invalid={Boolean(errors.description)} onChange={(e) => { setDescription(e.target.value); clear("description"); }}
            />
          </Field>
          {foreign && (
            <Field label="Exchange rate" className="span-2" error={errors.rate}>
              <div className="rate-row">
                <span className="small muted">1 {cur} =</span>
                <input
                  type="number" inputMode="decimal" min="0" step="any" placeholder="0.00" value={rate} aria-label={`${tripCurrency} for 1 ${cur}`}
                  aria-invalid={Boolean(errors.rate)} onChange={(e) => { setRate(e.target.value); setRateInfo({ state: "manual" }); clear("rate"); clear("split"); }}
                />
                <span className="small muted">{tripCurrency}</span>
                {hasLiveRates(cur, tripCurrency) && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => lookupRate(cur, date)} disabled={rateInfo?.state === "loading"} title="Get the rate for this date">
                    {rateInfo?.state === "loading" ? <span className="spinner" /> : <Icon name="refresh" size={14} />} Get rate
                  </button>
                )}
              </div>
              <span className="field-hint" aria-live="polite">
                {rateOk && typedCents > 0 ? <><strong className="tabular">{moneyIn(typedCents / 100)} = {money(totalCents / 100)}</strong>{" · "}</> : null}
                {rateInfo?.state === "loading" ? "Getting the rate…"
                  : rateInfo?.state === "ok" ? `European Central Bank rate for ${prettyDate(rateInfo.date)}; you can change it.`
                  : rateInfo?.state === "error" ? "Couldn't get the rate. Enter it yourself."
                  : !hasLiveRates(cur, tripCurrency) ? `No automatic rate for ${cur}. Enter the rate you paid.`
                  : "The rate used for this expense."}
              </span>
            </Field>
          )}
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
            <div className="small split-hint" aria-live="polite">
              {MODES.find((m) => m.key === mode).hint}
              {mode === "equal" && selected.length > 0 && totalCents > 0 && (
                <> <strong className="tabular">{totalCents % selected.length ? "about " : ""}{money(Math.floor(totalCents / selected.length) / 100)} each</strong></>
              )}
            </div>
            {preset && <div className="xs muted" style={{ marginTop: 2 }}><Icon name="info" size={11} /> Pre-filled with the trip&apos;s default split. Change it here for just this expense.</div>}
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
          {mode === "exact" && typedCents > 0 ? (
            <span className={left === 0 ? "text-pos" : "text-neg"}>
              {left === 0 ? "✓ Adds up" : left > 0 ? `${moneyIn(left / 100)} left` : `${moneyIn(-left / 100)} over`}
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
        {!editing && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={(e) => submit(e, true)}>Save &amp; add another</button>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy && <span className="spinner" />}
          {editing ? (busy ? "Saving…" : "Save changes") : (busy ? "Adding…" : "Add expense")}
        </button>
      </div>
    </form>
  );
}
