import { computeTotals, computeSettlements } from "@/lib/calc";
import { money } from "@/lib/format";

export default function Summary({ people, expenses }) {
  const totals = computeTotals(people, expenses);
  const settlements = computeSettlements(totals);
  const name = (id) => people.find((p) => p.id === id)?.name ?? "(removed)";

  if (!people.length) return <p className="empty">Add people to see balances.</p>;

  return (
    <div className="stack">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Person</th><th className="num">Paid</th><th className="num">Spent</th><th className="num">Balance</th></tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const t = totals[p.id];
              const bal = t.paid - t.share;
              return (
                <tr key={p.id}>
                  <td><span className="avatar sm">{p.name.slice(0, 1).toUpperCase()}</span> {p.name}</td>
                  <td className="num">{money(t.paid / 100)}</td>
                  <td className="num">{money(t.share / 100)}</td>
                  <td className="num">
                    {bal > 0 ? <span className="badge badge-pos">gets {money(bal / 100)}</span>
                      : bal < 0 ? <span className="badge badge-neg">owes {money(-bal / 100)}</span>
                      : <span className="badge">settled</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <h3 className="subhead">Settle up</h3>
        {settlements.length ? (
          <ul className="settle-list">
            {settlements.map((s, i) => (
              <li key={i}>
                <strong>{name(s.from)}</strong>
                <span className="arrow">→</span>
                <strong>{name(s.to)}</strong>
                <span className="settle-amt">{money(s.amt / 100)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">Everyone is settled up. 🎉</p>
        )}
      </div>
    </div>
  );
}
