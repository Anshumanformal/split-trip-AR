import { useEffect, useState } from "react";
import { computeFamilyTotals, computeTotals, familyMember, settleUp, spendingOnly } from "@/lib/calc";
import { useCurrency, useMoney } from "@/lib/useMoney";
import { shareText, summaryText } from "@/lib/share";
import { useToast } from "./ui/Toast";
import Icon from "./ui/Icon";
import { Avatar, EmptyState } from "./ui/Primitives";
import { familyIndex, headcount } from "./families";
import PayModal from "./PayModal";

// Presentation only: balances and suggested transfers come straight from lib/calc.
// Expenses are split per person (per head); balances and settle-up are per family
// (anyone without a family is their own family of 1, shown under their own name).
// Paid/Share show real spending; Net and Settle up also count recorded paybacks.
// Members of a family can owe each other too ("Inside the family"): in-family payments are
// required for families that have recorded money between their own members, optional otherwise.
// onMarkPaid (admin, open trip only) records a suggested payment as paid. A family-to-family one is
// recorded between the member who owes the most and the one owed the most (the server checks it per family).
// onUnmarkPaid (admin) removes a recorded payment, e.g. one marked by mistake.
// pay (anyone, when balances aren't filtered): { tripName, canSaveUpi, canReplaceUpi, onSaveUpi } shows a
// Pay button per suggested payment, which opens a UPI app with the receiver's UPI ID and the amount.
// tripName: shown in the shareable text summary (Share summary / Copy in Settle up, for every viewer).
export default function Summary({ people, expenses, header, onMarkPaid, onUnmarkPaid, pay, tripName = "Trip" }) {
  const money = useMoney();
  const currency = useCurrency();
  const toast = useToast();
  const fam = familyIndex(people);
  const spentPerson = computeTotals(people, spendingOnly(expenses));
  const personTotals = computeTotals(people, expenses);
  const spent = computeFamilyTotals(people, spentPerson);
  const totals = computeFamilyTotals(people, personTotals);
  const su = settleUp(people, expenses);
  const settlements = su.families;
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? "(removed)";
  const sameFamily = (a, b) => fam.groupOf(a) && fam.groupOf(a) === fam.groupOf(b);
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
  // Settle-up items: family-to-family ones are between family keys, in-family ones between people.
  const partiesOf = (s) => (s.family
    ? { from: s.from, to: s.to }
    : { from: familyMember(people, personTotals, s.from, true), to: payeeOf(s.to).id });
  const keyOf = (s) => `${s.family ? "in:" : ""}${s.from}-${s.to}-${s.amt}`;
  const markPaid = (s) => run(keyOf(s), () => onMarkPaid({ ...partiesOf(s), amt: s.amt }));
  const name = fam.labelOfKey; // settlement party (family key)
  const partyOf = (s) => (s.family ? nameOf : name);
  // A recorded payment: between families, or between two people of the same family.
  const payer = (e) => (sameFamily(e.paidBy, e.splitAmong[0])
    ? [nameOf(e.paidBy), nameOf(e.splitAmong[0])]
    : [fam.labelOf(e.paidBy), fam.labelOf(e.splitAmong[0])]);
  const outstanding = [...settlements, ...su.within].reduce((s, x) => s + x.amt, 0);
  // Who receives a family's money: the member owed the most if they have a UPI ID, else the first
  // member with one, else the member owed the most. The payment is recorded to them too.
  const payeeOf = (key) => {
    const ids = fam.byKey.get(key)?.memberIds ?? [];
    const top = people.find((x) => x.id === familyMember(people, personTotals, key, false));
    const p = (top?.upiId ? top : null) ?? ids.map((id) => people.find((x) => x.id === id)).find((x) => x?.upiId) ?? top;
    return { id: p.id, name: p.name, upiId: p.upiId ?? null };
  };
  const payeeFor = (s) => {
    if (!s.family) return payeeOf(s.to);
    const p = people.find((x) => x.id === s.to);
    return { id: p.id, name: p.name, upiId: p.upiId ?? null };
  };
  // The dialog closes on its own if the payment is no longer suggested (e.g. someone just marked it).
  const payingNow = paying && [...settlements, ...su.within, ...su.optional].find((x) => keyOf(x) === keyOf(paying));
  useEffect(() => { if (paying && !payingNow) setPaying(null); }, [paying, payingNow]);

  const todo = settlements.length + su.within.length;
  const summary = () => {
    const spending = spendingOnly(expenses);
    const dates = spending.map((e) => e.date).filter(Boolean).sort();
    const line = (s) => {
      const p = payeeFor(s);
      return { from: partyOf(s)(s.from), to: partyOf(s)(s.to), amount: s.amt / 100, upi: p.upiId, payeeName: p.name };
    };
    return summaryText({
      tripName, currency, totalSpent: spending.reduce((t, e) => t + e.amount, 0), firstDate: dates[0], lastDate: dates[dates.length - 1],
      payments: settlements.map(line),
      inside: withinGroups(su.within).map(([k, list]) => ({ family: name(k), payments: list.map(line) })),
    });
  };
  const shareSummary = () => shareText(summary());
  async function copySummary() {
    const text = summary();
    try {
      await navigator.clipboard.writeText(text);
      toast("Summary copied.", "ok");
    } catch {
      window.prompt("Copy this summary:", text);
    }
  }
  // In-family suggestions grouped by family, in family order: [[familyKey, items]].
  const withinGroups = (list) => fam.groups.map((g) => [g.key, list.filter((x) => x.family === g.key)]).filter(([, l]) => l.length);
  const item = (s) => {
    const key = keyOf(s);
    const n = partyOf(s);
    const avatar = (id) => (s.family ? nameOf(id) : fam.byKey.get(id)?.name);
    return (
      <li key={key} className="settle-item">
        <div className="settle-people">
          <Avatar name={avatar(s.from)} size="sm" /><strong className="strong">{n(s.from)}</strong>
          <span className="muted small">pays</span>
          <Avatar name={avatar(s.to)} size="sm" /><strong className="strong">{n(s.to)}</strong>
        </div>
        <span className="settle-side">
          <span className="settle-amt">{money(s.amt / 100)}</span>
          <span className="row-actions">
            {pay && (
              <button
                type="button" className="btn btn-primary btn-sm" onClick={() => setPaying(s)}
                aria-label={`Pay ${money(s.amt / 100)} from ${n(s.from)} to ${n(s.to)} with UPI`}
              >
                <Icon name="wallet" size={14} /> Pay
              </button>
            )}
            {onMarkPaid && (
              <button
                type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => markPaid(s)}
                aria-label={`Mark ${n(s.from)}'s payment of ${money(s.amt / 100)} to ${n(s.to)} as paid`}
              >
                {busy === key ? <span className="spinner" /> : <Icon name="checkCircle" size={14} />} Mark as paid
              </button>
            )}
          </span>
        </span>
      </li>
    );
  };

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
            return [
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
              </div>,
              ...(g.size > 1 ? g.memberIds.map((id) => {
                const m = spentPerson[id];
                const b = su.inFamily[id] ?? 0;
                return (
                  <div className="balance-row member" role="row" key={id}>
                    <span className="balance-person" role="cell">
                      <span className="balance-name"><span className="truncate">{nameOf(id)}</span></span>
                    </span>
                    <span className="balance-cell" role="cell"><span className="cap">Paid</span>{money(m.paid / 100)}</span>
                    <span className="balance-cell" role="cell"><span className="cap">Share</span>{money(m.share / 100)}</span>
                    <span className="balance-cell net" role="cell" title="Inside the family, after the family settles with others">
                      {b > 0 ? <span className="xs">gets <span className="nowrap">{money(b / 100)}</span> inside</span>
                        : b < 0 ? <span className="xs">owes <span className="nowrap">{money(-b / 100)}</span> inside</span>
                        : <span className="xs muted">square</span>}
                    </span>
                  </div>
                );
              }) : []),
            ];
          })}
        </div>
      </section>

      <section className="card" aria-labelledby="settle-title">
        <div className="card-header" style={{ marginBottom: "var(--space-4)" }}>
          <div>
            <h2 id="settle-title">Settle up</h2>
            <p>{todo ? `${todo} payment${todo === 1 ? "" : "s"} clears every balance.` : "Suggested payments to clear balances."}</p>
          </div>
          {todo > 0 && <span className="badge badge-warning">{money(outstanding / 100)} outstanding</span>}
        </div>
        <div className="row wrap" style={{ marginBottom: "var(--space-4)" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={shareSummary}><Icon name="share" size={14} /> Share summary</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={copySummary} aria-label="Copy summary"><Icon name="copy" size={14} /> Copy</button>
        </div>
        {settlements.length || su.within.length ? (
          <>
          {settlements.length > 0 && <ul className="settle-list">{settlements.map(item)}</ul>}
          {withinGroups(su.within).map(([k, list]) => (
            <div key={k} className="settle-inside">
              <div className="eyebrow">Inside {name(k)}</div>
              <ul className="settle-list">{list.map(item)}</ul>
            </div>
          ))}
          </>
        ) : (
          <div className="settled-state"><Icon name="checkCircle" /> Everyone is settled up.</div>
        )}
        {su.optional.length > 0 && (
          <details className="settle-optional">
            <summary>Inside families ({su.optional.length})</summary>
            <p className="xs muted">Only if family members keep their money separate. Once you mark one as paid, that family has to be square inside before the trip counts as settled.</p>
            {withinGroups(su.optional).map(([k, list]) => (
              <div key={k} className="settle-inside">
                <div className="eyebrow">Inside {name(k)}</div>
                <ul className="settle-list">{list.map(item)}</ul>
              </div>
            ))}
          </details>
        )}
        {onUnmarkPaid && payments.length > 0 && (
          <div className="paid-list">
            <div className="eyebrow">Marked as paid</div>
            <ul>
              {payments.map((e) => (
                <li key={e.id} className="paid-item">
                  <span className="truncate"><strong className="strong">{payer(e)[0]}</strong> <span className="muted">paid</span> <strong className="strong">{payer(e)[1]}</strong></span>
                  <span className="settle-side">
                    <span className="settle-amt">{money(e.amount)}</span>
                    <button
                      type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => run(e.id, () => onUnmarkPaid(e))}
                      aria-label={`Unmark ${payer(e)[0]}'s payment of ${money(e.amount)} to ${payer(e)[1]}`}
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
          s={payingNow} fromName={partyOf(payingNow)(payingNow.from)} toName={partyOf(payingNow)(payingNow.to)} payee={payeeFor(payingNow)}
          tripName={pay.tripName} canSaveUpi={pay.canSaveUpi} canReplaceUpi={pay.canReplaceUpi} onSaveUpi={pay.onSaveUpi}
          onMarkPaid={onMarkPaid && (() => markPaid(payingNow))}
          onClose={() => setPaying(null)}
        />
      )}
    </div>
  );
}
