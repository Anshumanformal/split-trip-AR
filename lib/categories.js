// Expense categories. Keys match the database check constraint on expenses.category;
// null means uncategorised. Payments (kind "settlement" or "transfer") never have a category.
// Kept free of app imports so tripFile.js and node tests can use it.

export const CATEGORIES = [
  { key: "food", label: "Food & drinks", color: "#f97316" },
  { key: "stay", label: "Stay", color: "#8b5cf6" },
  { key: "transport", label: "Transport & fuel", color: "#0ea5e9" },
  { key: "activities", label: "Activities & tickets", color: "#ec4899" },
  { key: "shopping", label: "Shopping", color: "#eab308" },
  { key: "groceries", label: "Groceries", color: "#22c55e" },
  { key: "other", label: "Other", color: "#64748b" },
];
export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);
export const UNCATEGORISED = "Uncategorised";
const UNCATEGORISED_COLOR = "#94a3b8";
// Value of the "Uncategorised" option in category filters.
export const NO_CATEGORY = "none";

const byKey = new Map(CATEGORIES.map((c) => [c.key, c]));

export const isCategory = (v) => typeof v === "string" && byKey.has(v);
/** A valid category key, or null for anything else (empty, unknown, missing). */
export const normCategory = (v) => (isCategory(v) ? v : null);
export const categoryLabel = (key) => byKey.get(key)?.label ?? UNCATEGORISED;
export const categoryColor = (key) => byKey.get(key)?.color ?? UNCATEGORISED_COLOR;

/** Filter predicate: "" = everything, NO_CATEGORY = uncategorised spending, otherwise one category. Payments only match "". */
export function matchesCategory(e, filter) {
  if (!filter) return true;
  if (e.kind === "settlement" || e.kind === "transfer") return false;
  return filter === NO_CATEGORY ? !isCategory(e.category) : e.category === filter;
}

/**
 * Spending per category (payments ignored), sorted by amount, then list order with
 * Uncategorised last. Rows: { key (null = uncategorised), label, color, amountC, amount, count, pct }.
 * pct is of total spending, rounded to 1 decimal.
 */
export function categoryBreakdown(expenses) {
  const rows = new Map();
  let totalC = 0;
  for (const e of expenses) {
    if (e.kind === "settlement" || e.kind === "transfer") continue;
    const key = normCategory(e.category);
    const c = Math.round(e.amount * 100);
    const r = rows.get(key) || { key, label: categoryLabel(key), color: categoryColor(key), amountC: 0, count: 0 };
    r.amountC += c;
    r.count += 1;
    rows.set(key, r);
    totalC += c;
  }
  const order = (k) => (k === null ? CATEGORIES.length : CATEGORY_KEYS.indexOf(k));
  return [...rows.values()]
    .sort((a, b) => b.amountC - a.amountC || order(a.key) - order(b.key))
    .map((r) => ({ ...r, amount: r.amountC / 100, pct: totalC ? Math.round((r.amountC / totalC) * 1000) / 10 : 0 }));
}
