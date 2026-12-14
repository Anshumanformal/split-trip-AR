import { useState } from "react";
import { computeFamilyTotals, computeTotals, computeSettlements, isPayment, spendingOnly } from "@/lib/calc";
import { money } from "@/lib/format";
import Icon from "./ui/Icon";
import { Avatar, EmptyState } from "./ui/Primitives";
import { familyIndex, headcount } from "./families";

// Presentation only: balances and suggested transfers come straight from lib/calc.
// Expenses are split per person (per head); balances and settle-up are per family
// (anyone without a family is their own family of 1, shown under their own name).
// Paid/Share show real spending; Net and Settle up also count recorded paybacks.
// onMarkPaid (admin, open trip only) records a suggested payment as paid, between the
// first members of the paying and receiving families (the server checks it per family).
// onUnmarkPaid (admin) removes a recorded payment, e.g. one marked by mistake.
export default function Summary({ people, expenses, header, onMarkPaid, onUnmarkPaid }) {
  const fam = familyIndex(people);
  const spent = computeFamilyTotals(people, computeTotals(people, spendingOnly(expenses)));
  const totals = computeFamilyTotals(people, computeTotals(people, expenses));
  const settlements = computeSettlements(totals);
  const payments = expenses.filter(isPayment).sort((a, b) => b.createdAt - a.createdAt);
  const paidBack = payments.reduce((s, e) => s + e.amount, 0);
  const [busy, setBusy] = useState(null); // one action at a time, so a double click can't record twice
  async function run(key, fn) {
    if (busy !== null) return;
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  }
  const markPaid = (s, key) => run(key, () => onMarkPaid({ from: fam.rep(s.from), to: fam.rep(s.to), amt: s.amt }));
  const name = fam.labelOfKey; // settlement party (family key)
  const payer = fam.labelOf; // recorded payment party (person id) -> their family's name
  const outstanding = settlements.reduce((s, x) => s + x.amt, 0);

  if (!people.length) {
    return <div className="card"><EmptyState icon="scale" title="No balances yet">Add people to see who owes whom.</EmptyState></div>;
  }

  return (
    <div className="two-col">
      <section className="card card-flush" aria-labelledby="balances-title">
        <div className="list-head">
          <div>
            <h2 id="balances-title">Balances</h2>
            <p className="muted small">What each {fam.hasFamilies ? "family" : "person"} paid versus their share{fam.hasFamilies ? " (expenses are split per head)" : ""}{paidBack ? `; net includes ${money(paidBack)} already paid back` : ""}.</p>
          </div>
          {header}
        </div>
        <div className="balance-list" role="table" aria-label="Balances">
          <div className="balance-row head" role="row">
            <span role="columnheader">{fam.hasFamilies ? "Family" : "Person"}</span>
            <span role="columnheader" className="balance-cell">Paid</span>
            <span role="columnheader" className="balance-cell">Share</span>
            <span role="columnheader" className="balance-cell">Net</span>
          </div>
          {fam.groups.map((g) => {
            const t = spent[g.key];
            const bal = totals[g.key].paid - totals[g.key].share;
            return (
              <div className="balance-row" role="row" key={g.key}>
                <span className="balance-person" role="cell">
                  <Avatar name={g.name} />
                  <span className="balance-name">
                    <span className="truncate">{name(g.key)}</span>
                    {fam.hasFamilies && <span className="xs muted">{headcount(g.size)}</span>}
                  </span>
                </span>
                <span className="balance-cell" role="cell"><span className="cap">Paid</span>{money(t.paid / 100)}</span>
                <span className="balance-cell" role="cell"><span className="cap">Share</span>{money(t.share / 100)}</span>
                <span className="balance-cell net" role="cell">
                  {bal > 0 ? <span className="badge badge-pos">+ gets {money(bal / 100)}</span>
                    : bal < 0 ? <span className="badge badge-neg">− owes {money(-bal / 100)}</span>
                    : <span className="badge">settled</span>}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card" aria-labelledby="settle-title">
        <div className="card-header" style={{ marginBottom: "var(--space-4)" }}>
          <div>
            <h2 id="settle-title">Settle up</h2>
            <p>{settlements.length ? `${settlements.length} payment${settlements.length === 1 ? "" : "s"} clears every balance.` : "Suggested payments to clear balances."}</p>
          </div>
          {settlements.length > 0 && <span className="badge badge-warning">{money(outstanding / 100)} outstanding</span>}
        </div>
        {settlements.length ? (
          <ul className="settle-list">
            {settlements.map((s) => {
              const key = `${s.from}-${s.to}-${s.amt}`;
              return (
                <li key={key} className="settle-item">
                  <div className="settle-people">
                    <Avatar name={fam.byKey.get(s.from)?.name} size="sm" /><strong className="strong">{name(s.from)}</strong>
                    <span className="muted small">pays</span>
                    <Avatar name={fam.byKey.get(s.to)?.name} size="sm" /><strong className="strong">{name(s.to)}</strong>
                  </div>
                  <span className="settle-side">
                    <span className="settle-amt">{money(s.amt / 100)}</span>
                    {onMarkPaid && (
                      <button
                        type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => markPaid(s, key)}
                        aria-label={`Mark ${name(s.from)}'s payment of ${money(s.amt / 100)} to ${name(s.to)} as paid`}
                      >
                        {busy === key ? <span className="spinner" /> : <Icon name="checkCircle" size={14} />} Mark as paid
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="settled-state"><Icon name="checkCircle" /> Everyone is settled up.</div>
        )}
        {onUnmarkPaid && payments.length > 0 && (
          <div className="paid-list">
            <div className="eyebrow">Marked as paid</div>
            <ul>
              {payments.map((e) => (
                <li key={e.id} className="paid-item">
                  <span className="truncate"><strong className="strong">{payer(e.paidBy)}</strong> <span className="muted">paid</span> <strong className="strong">{payer(e.splitAmong[0])}</strong></span>
                  <span className="settle-side">
                    <span className="settle-amt">{money(e.amount)}</span>
                    <button
                      type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => run(e.id, () => onUnmarkPaid(e))}
                      aria-label={`Unmark ${payer(e.paidBy)}'s payment of ${money(e.amount)} to ${payer(e.splitAmong[0])}`}
                    >
                      {busy === e.id ? <span className="spinner" /> : <Icon name="refresh" size={14} />} Unmark
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
