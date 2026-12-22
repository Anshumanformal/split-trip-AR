"use client";

import { useMoney } from "@/lib/useMoney";
import { money as formatMoney, prettyDate } from "@/lib/format";
import { weightLabel } from "@/lib/split";
import { CATEGORIES, NO_CATEGORY, categoryColor, categoryLabel, isCategory } from "@/lib/categories";
import Icon from "./ui/Icon";
import { useConfirm } from "./ui/Confirm";
import { familyIndex } from "./families";
import { isPayment } from "@/lib/calc";

// Day on top, mm/yyyy below: the same dd/mm/yyyy date, stacked.
function DateTile({ iso }) {
  return (
    <div className="expense-date" aria-hidden="true" title={prettyDate(iso)}>
      <div className="d">{iso.slice(8, 10)}</div>
      <div className="m">{iso.slice(5, 7)}/{iso.slice(0, 4)}</div>
    </div>
  );
}

export function CategoryTag({ category }) {
  if (!isCategory(category)) return null;
  return (
    <span className="cat-tag">
      <span className="cat-dot" style={{ background: categoryColor(category) }} aria-hidden="true" />
      {categoryLabel(category)}
    </span>
  );
}

// Category filter for the expense list (value "" = all; pair with matchesCategory from lib/categories).
// Lists only categories that are used, and renders nothing until at least one expense has a category.
export function CategoryFilter({ expenses, value, onChange }) {
  const spend = expenses.filter((e) => !isPayment(e));
  const count = (key) => spend.filter((e) => (key === NO_CATEGORY ? !isCategory(e.category) : e.category === key)).length;
  const used = CATEGORIES.filter((c) => count(c.key));
  if (!used.length && !value) return null;
  const none = count(NO_CATEGORY);
  return (
    <select className="select-sm cat-filter" aria-label="Filter by category" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All categories</option>
      {used.map((c) => <option key={c.key} value={c.key}>{c.label} ({count(c.key)})</option>)}
      {(none > 0 || value === NO_CATEGORY) && <option value={NO_CATEGORY}>Uncategorised ({none})</option>}
      {value && value !== NO_CATEGORY && !used.some((c) => c.key === value) && <option value={value}>{categoryLabel(value)} (0)</option>}
    </select>
  );
}

// canUnmark (admin): a recorded payment can be unmarked even on a locked trip; that reopens the trip.
export default function ExpenseList({ people, expenses, canEdit, canDelete, canUnmark, tripLocked, showSource, onEdit, onRemove, fileCounts, onFiles }) {
  const money = useMoney();
  const confirm = useConfirm();
  const name = (id) => people.find((p) => p.id === id)?.name ?? "(removed)";
  // Paybacks are between families (a single person is their own family, shown by name).
  const fam = familyIndex(people);
  const party = (id) => (fam.groupOf(id) ? fam.labelOf(id) : "(removed)");
  const familyOf = (id) => (fam.groupOf(id)?.isFamily ? fam.groupOf(id).name : "");
  const sorted = [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  if (!sorted.length) return null;

  async function remove(e) {
    const ok = e.kind === "settlement" ? await confirm({
      title: "Unmark this payment?", tone: "warning", icon: "refresh", confirmLabel: "Unmark payment",
      message: `The ${money(e.amount)} payment from ${party(e.paidBy)} to ${party(e.splitAmong[0])} will be removed and balances recalculated.` +
        (tripLocked ? "\n\nThe trip is no longer fully settled, so it will be unlocked." : ""),
    }) : e.kind === "transfer" ? await confirm({
      title: "Delete money given?", tone: "danger", icon: "trash", confirmLabel: "Delete",
      message: `${name(e.paidBy)} → ${name(e.splitAmong[0])} (${money(e.amount)}) will be removed and balances will be recalculated.`,
    }) : await confirm({
      title: "Delete expense?", tone: "danger", icon: "trash", confirmLabel: "Delete expense",
      message: `“${e.description}” (${money(e.amount)})${fileCounts?.[e.id] ? ` and its ${fileCounts[e.id] === 1 ? "attached file" : `${fileCounts[e.id]} attached files`}` : ""} will be permanently removed and balances will be recalculated.`,
    });
    if (ok) onRemove(e.id);
  }

  return (
    <ul className="expense-list">
      {sorted.map((e) => e.kind === "settlement" ? (
        <li key={e.id} className="expense expense-payment">
          <DateTile iso={e.date} />
          <div className="expense-main">
            <div className="expense-title">
              <span className="truncate">{fam.hasFamilies ? `${party(e.paidBy)} → ${party(e.splitAmong[0])}` : `${name(e.paidBy)} paid ${name(e.splitAmong[0])}`}</span>
              <span className="badge badge-pos"><Icon name="checkCircle" size={11} /> Settlement</span>
            </div>
            <div className="expense-sub">Payback marked as paid by the admin. Not counted as spending.</div>
          </div>
          <div className="expense-side">
            <span className="expense-amt">{money(e.amount)}</span>
            {canUnmark && (
              <button className="btn btn-ghost btn-sm" title="Unmark payment" aria-label={`Unmark payment from ${party(e.paidBy)} to ${party(e.splitAmong[0])}`} onClick={() => remove(e)}>
                <Icon name="refresh" size={14} /> Unmark
              </button>
            )}
          </div>
        </li>
      ) : e.kind === "transfer" ? (
        <li key={e.id} className="expense expense-transfer">
          <DateTile iso={e.date} />
          <div className="expense-main">
            <div className="expense-title">
              <span className="truncate">{name(e.paidBy)} → {name(e.splitAmong[0])}</span>
              <span className="badge badge-info"><Icon name="send" size={11} /> Money given</span>
              {showSource && e.addedVia === "link" && <span className="badge badge-info"><Icon name="link" size={11} /> via link</span>}
            </div>
            <div className="expense-sub">
              {e.description}
              {(familyOf(e.paidBy) || familyOf(e.splitAmong[0])) && fam.groupOf(e.paidBy) !== fam.groupOf(e.splitAmong[0]) && ` · ${party(e.paidBy)} → ${party(e.splitAmong[0])}`}
              {" · "}Not counted as spending
            </div>
            {e.notes && <div className="expense-notes" title={e.notes}><Icon name="message" size={12} /> {e.notes}</div>}
          </div>
          <div className="expense-side">
            <span className="expense-amt">{money(e.amount)}</span>
            {canEdit && (
              <button className="icon-btn" title="Edit" aria-label={`Edit money given from ${name(e.paidBy)} to ${name(e.splitAmong[0])}`} onClick={() => onEdit(e)}>
                <Icon name="edit" size={16} />
              </button>
            )}
            {canDelete && (
              <button className="icon-btn danger" title="Delete" aria-label={`Delete money given from ${name(e.paidBy)} to ${name(e.splitAmong[0])}`} onClick={() => remove(e)}>
                <Icon name="trash" size={16} />
              </button>
            )}
          </div>
        </li>
      ) : (
        <li key={e.id} className="expense">
          <DateTile iso={e.date} />
          <div className="expense-main">
            <div className="expense-title">
              <span className="truncate">{e.description}</span>
              {showSource && e.addedVia === "link" && <span className="badge badge-info"><Icon name="link" size={11} /> via link</span>}
            </div>
            <div className="expense-sub">
              {isCategory(e.category) && <><CategoryTag category={e.category} />{" · "}</>}
              Paid by <strong className="strong">{name(e.paidBy)}</strong>
              {familyOf(e.paidBy) && <span className="family-tag">{familyOf(e.paidBy)}</span>}
              {" · "}
              {e.shares && (e.splitMode === "shares" || e.splitMode === "percent")
                ? `${e.splitMode === "shares" ? "By shares" : "By %"}: ${Object.entries(e.shares).map(([id, amt]) => `${name(id)} ${weightLabel(e.splitMode, e.splitWeights?.[id]) ?? ""} (${money(amt)})`).join(", ")}`
                : e.shares && e.originalCurrency && e.splitWeights
                ? Object.entries(e.splitWeights).map(([id, amt]) => `${name(id)} ${formatMoney(amt, e.originalCurrency)}`).join(", ")
                : e.shares
                ? Object.entries(e.shares).map(([id, amt]) => `${name(id)} ${money(amt)}`).join(", ")
                : e.splitAmong.length === people.length && people.length > 1
                  ? `Split equally among everyone (${e.splitAmong.length})`
                  : `Split equally: ${e.splitAmong.map(name).join(", ")}`}
            </div>
            {e.originalCurrency && (
              <div className="orig-amount tabular">
                Paid {formatMoney(e.originalAmount, e.originalCurrency)} · 1 {e.originalCurrency} = {+e.conversionRate} {"→"} {money(e.amount)}
              </div>
            )}
            {e.notes && <div className="expense-notes" title={e.notes}><Icon name="message" size={12} /> {e.notes}</div>}
          </div>
          <div className="expense-side">
            <span className="expense-amt">{money(e.amount)}</span>
            {onFiles && (canEdit || fileCounts?.[e.id] > 0) && (
              <button
                className="icon-btn att-btn" title="Receipts & bills" onClick={() => onFiles(e)}
                aria-label={`Receipts and bills for ${e.description}${fileCounts?.[e.id] ? ` (${fileCounts[e.id]})` : ""}`}
              >
                <Icon name="paperclip" size={16} />
                {fileCounts?.[e.id] > 0 && <span className="att-count" aria-hidden="true">{fileCounts[e.id]}</span>}
              </button>
            )}
            {canEdit && (
              <button className="icon-btn" title="Edit expense" aria-label={`Edit ${e.description}`} onClick={() => onEdit(e)}>
                <Icon name="edit" size={16} />
              </button>
            )}
            {canDelete && (
              <button className="icon-btn danger" title="Delete expense" aria-label={`Delete ${e.description}`} onClick={() => remove(e)}>
                <Icon name="trash" size={16} />
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
