"use client";

import { useMoney } from "@/lib/useMoney";
import { categoryBreakdown } from "@/lib/categories";

// Dashboard card: spending per category (payments ignored). Renders nothing without spending.
export default function CategoryBreakdown({ expenses }) {
  const money = useMoney();
  const rows = categoryBreakdown(expenses);
  if (!rows.length) return null;
  const max = Math.max(...rows.map((r) => r.amountC), 0);
  const allUncategorised = rows.every((r) => r.key === null);
  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>Spending by category</h2>
          <p>{allUncategorised ? "Pick a category when adding or editing an expense to see where the money went." : "Where the money went. Payments aren't included."}</p>
        </div>
      </div>
      <ul className="hbars cat-bars">
        {rows.map((r) => (
          <li key={r.key ?? "none"} className={r.key ? "" : "uncategorised"}>
            <div className="hbar-head">
              <span className="truncate strong">
                <span className="cat-dot" style={{ background: r.color }} aria-hidden="true" />
                {r.label}
              </span>
              <span className="tabular muted">
                {money(r.amount)} · {r.pct}% · {r.count} {r.count === 1 ? "expense" : "expenses"}
              </span>
            </div>
            <div className="hbar-track" aria-hidden="true">
              <div className="hbar-fill" style={{ width: max ? `${(r.amountC / max) * 100}%` : 0, background: r.color }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
