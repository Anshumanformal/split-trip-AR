"use client";

import { money, prettyDate } from "@/lib/format";

export default function ExpenseList({ people, expenses, canEdit, canDelete, showSource, onEdit, onRemove }) {
  const name = (id) => people.find((p) => p.id === id)?.name ?? "(removed)";
  const sorted = [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  if (!sorted.length) return <p className="empty">No expenses for this period.</p>;

  return (
    <ul className="expense-list">
      {sorted.map((e) => (
        <li key={e.id} className="expense">
          <div className="expense-main">
            <div className="expense-title">
              {e.description}
              {showSource && e.addedVia === "link" && <span className="badge badge-info">via link</span>}
            </div>
            <div className="muted small">
              {prettyDate(e.date)} · paid by <strong>{name(e.paidBy)}</strong>
            </div>
            <div className="muted small">
              {e.shares
                ? Object.entries(e.shares).map(([id, amt]) => `${name(id)} ${money(amt)}`).join(", ")
                : `Split equally: ${e.splitAmong.map(name).join(", ")}`}
            </div>
          </div>
          <div className="expense-side">
            <span className="expense-amt">{money(e.amount)}</span>
            {canEdit && (
              <button className="icon-btn" title="Edit expense" aria-label={`Edit ${e.description}`} onClick={() => onEdit(e)}>
                ✏️
              </button>
            )}
            {canDelete && (
              <button
                className="icon-btn" title="Delete expense"
                onClick={() => confirm(`Delete "${e.description}"?`) && onRemove(e.id)}
              >
                🗑
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
