import { useEffect, useState } from "react";
import { computeFamilyTotals, computeTotals, computeSettlements, spendingOnly } from "@/lib/calc";
import { useMoney } from "@/lib/useMoney";
import Icon from "./ui/Icon";
import { Avatar, EmptyState } from "./ui/Primitives";
import { familyIndex, headcount } from "./families";
import PayModal from "./PayModal";

// Presentation only: balances and suggested transfers come straight from lib/calc.
// Expenses are split per person (per head); balances and settle-up are per family
// (anyone without a family is their own family of 1, shown under their own name).
// Paid/Share show real spending; Net and Settle up also count recorded paybacks.
// onMarkPaid (admin, open trip only) records a suggested payment as paid, between the
// first members of the paying and receiving families (the server checks it per family).
// onUnmarkPaid (admin) removes a recorded payment, e.g. one marked by mistake.
// pay (anyone, when balances aren't filtered): { tripName, canSaveUpi, canReplaceUpi, onSaveUpi } shows a
// Pay button per suggested payment, which opens a UPI app with the receiver's UPI ID and the amount.
export default function Summary({ people, expenses, header, onMarkPaid, onUnmarkPaid, pay }) {
  const money = useMoney();
  const fam = familyIndex(people);
  const spent = computeFamilyTotals(people, computeTotals(people, spendingOnly(expenses)));
  const totals = computeFamilyTotals(people, computeTotals(people, expenses));
  const settlements = computeSettlements(totals);
  const payments = expenses.filter((e) => e.kind === "settlement").sort((a, b) => b.createdAt - a.createdAt);
  const paidBack = payments.reduce((s, e) => s + e.amount, 0);
  const given = expenses.filter((e) => e.kind === "transfer").reduce((s, e) => s + e.amount, 0);
  const netIncludes = [paidBack && `${money(paidBack)} already paid back`, given && `${money(given)} money given`].filter(Boolean).join(" and ");
  const [busy, setBusy] = useState(null); // one action at a time, so a double click can't record twice
  const [paying, setPaying] = useState(null); // settlement shown in the Pay dialog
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
  // Whose UPI ID receives a family's money: the first member with one saved, else the family's first member.
  const payeeOf = (key) => {
    const ids = fam.byKey.get(key)?.memberIds ?? [];
    const p = ids.map((id) => people.find((x) => x.id === id)).find((x) => x?.upiId) ?? people.find((x) => x.id === fam.rep(key));
    return { id: p.id, name: p.name, upiId: p.upiId ?? null };
  };
  // The dialog closes on its own if the payment is no longer suggested (e.g. someone just marked it).
  const payingNow = paying && settlements.find((x) => x.from === paying.from && x.to === paying.to && x.amt === paying.amt);
  useEffect(() => { if (paying && !payingNow) setPaying(null); }, [paying, payingNow]);

  if (!people.length) {
    return <div className="card"><EmptyState icon="scale" title="No balances yet">Add people to see who owes whom.</EmptyState></div>;
  }

  return (
    <div className="two-col">
      <section className="card card-flush" aria-labelledby="balances-title">
        <div className="list-head">
          <div>
            <h2 id="balances-title">Balances</h2>
            <p className="muted small">What each {fam.hasFamilies ? "family" : "person"} paid versus their share{fam.hasFamilies ? " (expenses are split per head)" : ""}{netIncludes ? `; net includes ${netIncludes}` : ""}.</p>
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
                    <span className="row-actions">
                    {pay && (
                      <button
                        type="button" className="btn btn-primary btn-sm" onClick={() => setPaying(s)}
                        aria-label={`Pay ${money(s.amt / 100)} from ${name(s.from)} to ${name(s.to)} with UPI`}
                      >
                        <Icon name="wallet" size={14} /> Pay
                      </button>
                    )}
                    {onMarkPaid && (
                      <button
                        type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => markPaid(s, key)}
                        aria-label={`Mark ${name(s.from)}'s payment of ${money(s.amt / 100)} to ${name(s.to)} as paid`}
                      >
                        {busy === key ? <span className="spinner" /> : <Icon name="checkCircle" size={14} />} Mark as paid
                      </button>
                    )}
                    </span>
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
      {pay && payingNow && (
        <PayModal
          s={payingNow} fromName={name(payingNow.from)} toName={name(payingNow.to)} payee={payeeOf(payingNow.to)}
          tripName={pay.tripName} canSaveUpi={pay.canSaveUpi} canReplaceUpi={pay.canReplaceUpi} onSaveUpi={pay.onSaveUpi}
          onMarkPaid={onMarkPaid && (() => run(`${payingNow.from}-${payingNow.to}-${payingNow.amt}`, () => onMarkPaid({ from: fam.rep(payingNow.from), to: fam.rep(payingNow.to), amt: payingNow.amt })))}
          onClose={() => setPaying(null)}
        />
      )}
    </div>
  );
}
