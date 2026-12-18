// Splitting a total by weights (shares like 2:1, or percentages). Everything is in paise.

export const SPLIT_MODES = ["equal", "shares", "percent", "exact"];

// Splits totalCents in proportion to weights (non-negative numbers), so the parts add up exactly:
// everyone gets the rounded-down amount, then the leftover paise go to the biggest remainders
// (ties: earlier in the list first). Returns an array of integer paise in the same order.
export function allocate(totalCents, weights) {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!(sum > 0) || !(totalCents >= 0)) return weights.map(() => 0);
  const exact = weights.map((w) => (totalCents * w) / sum);
  const parts = exact.map((x) => Math.floor(x + 1e-9));
  let left = totalCents - parts.reduce((s, c) => s + c, 0);
  const order = exact.map((x, i) => [x - parts[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) parts[order[k][1]] += 1;
  return parts;
}

// Equal split, matching calc.js: leftover paise go to the first people in the list.
export function equalParts(totalCents, n) {
  if (!n) return [];
  const base = Math.floor(totalCents / n);
  return Array.from({ length: n }, (_, i) => base + (i < totalCents - base * n ? 1 : 0));
}

// The mode an expense was entered with. Rows from before split modes existed have only shares.
export function splitModeOf(e) {
  if (!e?.shares) return "equal";
  return e.splitMode === "shares" || e.splitMode === "percent" ? e.splitMode : "exact";
}

const trimNum = (n) => String(Math.round(n * 100) / 100);

// Short text for one person's part, e.g. "2 shares", "25%" (null for equal and exact amounts).
export function weightLabel(mode, w) {
  if (w === undefined || w === null) return null;
  if (mode === "shares") return `${trimNum(w)} ${Number(w) === 1 ? "share" : "shares"}`;
  if (mode === "percent") return `${trimNum(w)}%`;
  return null;
}
