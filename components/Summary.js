import { computeTotals, computeSettlements } from "@/lib/calc";
import { money } from "@/lib/format";
import Icon from "./ui/Icon";
import { Avatar, EmptyState } from "./ui/Primitives";

// Presentation only: balances and suggested transfers come straight from lib/calc.
export default function Summary({ people, expenses, header }) {
  const totals = computeTotals(people, expenses);
  const settlements = computeSettlements(totals);
  const name = (id) => people.find((p) => p.id === id)?.name ?? "(removed)";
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
            <p className="muted small">What each person paid versus their share.</p>
          </div>
          {header}
        </div>
        <div className="balance-list" role="table" aria-label="Balances">
          <div className="balance-row head" role="row">
            <span role="columnheader">Person</span>
            <span role="columnheader" className="balance-cell">Paid</span>
            <span role="columnheader" className="balance-cell">Share</span>
            <span role="columnheader" className="balance-cell">Net</span>
          </div>
          {people.map((p) => {
            const t = totals[p.id];
            const bal = t.paid - t.share;
            return (
              <div className="balance-row" role="row" key={p.id}>
                <span className="balance-person" role="cell"><Avatar name={p.name} /> <span className="truncate">{p.name}</span></span>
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
            {settlements.map((s, i) => (
              <li key={i} className="settle-item">
                <div className="settle-people">
                  <Avatar name={name(s.from)} size="sm" /><strong className="strong">{name(s.from)}</strong>
                  <span className="muted small">pays</span>
                  <Avatar name={name(s.to)} size="sm" /><strong className="strong">{name(s.to)}</strong>
                </div>
                <span className="settle-amt">{money(s.amt / 100)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="settled-state"><Icon name="checkCircle" /> Everyone is settled up.</div>
        )}
      </section>
    </div>
  );
}
