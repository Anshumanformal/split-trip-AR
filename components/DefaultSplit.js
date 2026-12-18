"use client";

import { useState } from "react";
import { hasAtMost2Decimals, toCents } from "@/lib/format";
import { allocate } from "@/lib/split";
import Icon from "./ui/Icon";
import Modal from "./ui/Modal";
import { Avatar } from "./ui/Primitives";
import { familyIndex } from "./families";

// The trip's default split ({ mode: "shares" | "percent", weights: { personId: n } }, null = equally)
// pre-fills new expenses; each expense can still be split differently.
const MODES = [
  { key: "equal", label: "Equally", hint: "New expenses are split equally among everyone." },
  { key: "shares", label: "Shares", hint: "e.g. 2 for a couple and 1 for a single. A blank counts as 1; 0 leaves the person out." },
  { key: "percent", label: "%", title: "Percentages", hint: "Give each person a percentage; together they make 100%." },
];
const fmt = (n) => String(Math.round(n * 100) / 100);
const MAX_SHARES = 1000000;

// Weights of current people only (people removed since the default was set are ignored).
function currentWeights(split, people) {
  const w = split?.weights || {};
  return people.map((p) => ({ p, w: typeof w[p.id] === "number" ? w[p.id] : null }));
}

// Text for the Settings row, plus a warning when the default no longer fits the people on the trip.
export function describeDefaultSplit(split, people) {
  if (!split || (split.mode !== "shares" && split.mode !== "percent")) return { text: "Equally among everyone.", warning: null };
  const rows = currentWeights(split, people);
  if (split.mode === "percent") {
    const sum = rows.reduce((s, r) => s + toCents(r.w ?? 0), 0);
    const listed = rows.filter((r) => r.w > 0).map((r) => `${r.p.name} ${fmt(r.w)}%`);
    return {
      text: `By percentage: ${listed.join(", ") || "nobody"}.`,
      warning: sum !== 10000 ? `These add up to ${sum / 100}% for the people now on the trip, so new expenses will ask you to fix them. Update the default.` : null,
    };
  }
  const listed = rows.filter((r) => r.w !== 0).map((r) => `${r.p.name} ${fmt(r.w ?? 1)}`);
  return { text: `By shares: ${listed.join(", ") || "nobody"}.`, warning: null };
}

export default function DefaultSplitModal({ people, split, onSave, onClose }) {
  const initialMode = split?.mode === "shares" || split?.mode === "percent" ? split.mode : "equal";
  const [mode, setMode] = useState(initialMode);
  const [vals, setVals] = useState(() => {
    const v = { shares: {}, percent: {} };
    if (initialMode !== "equal") for (const { p, w } of currentWeights(split, people)) if (w !== null) v[initialMode][p.id] = String(w);
    return v;
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fam = familyIndex(people);

  const raw = (id) => vals[mode]?.[id] ?? "";
  const num = (id) => {
    const v = String(raw(id)).trim();
    if (v === "") return mode === "shares" ? 1 : 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };
  const setVal = (id, v) => { setVals((s) => ({ ...s, [mode]: { ...s[mode], [id]: v } })); setError(""); };
  const pctLeft = 10000 - people.reduce((s, p) => s + toCents(num(p.id) || 0), 0);
  const totalShares = people.reduce((s, p) => s + (num(p.id) > 0 ? num(p.id) : 0), 0);

  function splitEvenly() {
    const ids = people.map((p) => p.id);
    const pcts = allocate(10000, ids.map(() => 1));
    setVals((s) => ({ ...s, percent: Object.fromEntries(ids.map((id, i) => [id, String(pcts[i] / 100)])) }));
    setError("");
  }

  function pick(m) {
    if (m === "percent" && !Object.keys(vals.percent).length && people.length) {
      const pcts = allocate(10000, people.map(() => 1));
      setVals((s) => ({ ...s, percent: Object.fromEntries(people.map((p, i) => [p.id, String(pcts[i] / 100)])) }));
    }
    setMode(m);
    setError("");
  }

  async function submit(ev) {
    ev.preventDefault();
    let next = null;
    if (mode !== "equal") {
      const bad = people.find((p) => {
        const v = String(raw(p.id)).trim();
        const n = num(p.id);
        return (v !== "" && !hasAtMost2Decimals(v)) || !(n >= 0) || n > (mode === "percent" ? 100 : MAX_SHARES);
      });
      if (bad) return setError(`${bad.name}: enter a number${mode === "percent" ? " from 0 to 100" : ""} with at most 2 decimals.`);
      if (mode === "percent" && pctLeft !== 0) return setError(`Percentages must add up to 100% (${pctLeft > 0 ? `${pctLeft / 100}% left` : `${-pctLeft / 100}% over`}).`);
      if (mode === "shares" && !(totalShares > 0)) return setError("Give at least one person a share.");
      next = { mode, weights: Object.fromEntries(people.map((p) => [p.id, Math.round(num(p.id) * 100) / 100])) };
    }
    const current = initialMode === "equal" ? null : {
      mode: initialMode,
      weights: Object.fromEntries(currentWeights(split, people).map(({ p, w }) => [p.id, w ?? (initialMode === "shares" ? 1 : 0)])),
    };
    if (JSON.stringify(next) === JSON.stringify(current)) return onClose();
    setBusy(true);
    try {
      await onSave(next);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const hint = MODES.find((m) => m.key === mode).hint;
  return (
    <Modal title="Default split" description="Used to pre-fill new expenses. You can still change the split on any expense." onClose={onClose}>
      <form onSubmit={submit} noValidate className="stack">
        <div className="segmented small" role="group" aria-label="Default split method">
          {MODES.map((m) => (
            <button key={m.key} type="button" aria-pressed={mode === m.key} className={mode === m.key ? "active" : ""} title={m.title || m.label} aria-label={m.title || m.label} onClick={() => pick(m.key)}>{m.label}</button>
          ))}
        </div>
        <p className="xs muted" style={{ margin: 0 }}>{hint}</p>
        {mode !== "equal" && (
          <>
            <div className="split-list">
              {people.map((p) => {
                const share = mode === "shares" && totalShares > 0 && num(p.id) > 0 ? `${fmt((num(p.id) / totalShares) * 100)}%` : "";
                return (
                  <div key={p.id} className="split-row">
                    <span className="check">
                      <Avatar name={p.name} size="sm" />
                      <span>{p.name}</span>
                      {fam.groupOf(p.id)?.isFamily && <small className="family-tag">{fam.groupOf(p.id).name}</small>}
                    </span>
                    <span className="split-weight">
                      <span className="muted xs tabular">{share ? `≈ ${share}` : ""}</span>
                      <span className="input-group">
                        <input
                          type="number" inputMode="decimal" min="0" step={mode === "percent" ? "0.01" : "0.5"} max={mode === "percent" ? 100 : undefined}
                          placeholder={mode === "shares" ? "1" : "0"} aria-label={`${p.name}'s default ${mode === "percent" ? "percentage" : "shares"}`}
                          value={raw(p.id)} onChange={(e) => setVal(p.id, e.target.value)}
                        />
                        {mode === "percent" && <span className="suffix" aria-hidden="true">%</span>}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="row between wrap small">
              {mode === "percent" ? (
                <span className={pctLeft === 0 ? "text-pos" : "text-neg"}>{pctLeft === 0 ? "Adds up to 100%" : pctLeft > 0 ? `${pctLeft / 100}% left` : `${-pctLeft / 100}% over`}</span>
              ) : (
                <span className="muted">{fmt(totalShares)} shares in total</span>
              )}
              {mode === "percent" && <button type="button" className="btn btn-ghost btn-sm" onClick={splitEvenly}>Split 100% evenly</button>}
            </div>
          </>
        )}
        {error && <span className="field-error" role="alert"><Icon name="alert" size={12} />{error}</span>}
        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}
