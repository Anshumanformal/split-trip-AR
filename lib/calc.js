// All maths in paise (integer cents) to avoid floating point drift.

// Recorded paybacks ("Mark as paid") count towards balances but aren't spending.
// Payments move money between people: settle-ups ("settlement") and money given ("transfer").
// They change balances but aren't spending.
export const isPayment = (e) => e.kind === "settlement" || e.kind === "transfer";
export const spendingOnly = (expenses) => expenses.filter((e) => !isPayment(e));

export function computeTotals(people, expenses) {
  const totals = {};
  people.forEach((p) => (totals[p.id] = { paid: 0, share: 0 }));

  expenses.forEach((e) => {
    const cents = Math.round(e.amount * 100);
    if (totals[e.paidBy]) totals[e.paidBy].paid += cents;
    if (e.shares) {
      Object.entries(e.shares).forEach(([pid, amt]) => {
        if (totals[pid]) totals[pid].share += Math.round(amt * 100);
      });
      return;
    }
    const n = e.splitAmong.length;
    const base = Math.floor(cents / n);
    let remainder = cents - base * n;
    e.splitAmong.forEach((pid) => {
      if (!totals[pid]) return;
      totals[pid].share += base + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder--;
    });
  });

  return totals;
}

export function computeSettlements(totals) {
  const creditors = [];
  const debtors = [];
  Object.entries(totals).forEach(([id, t]) => {
    const bal = t.paid - t.share;
    if (bal > 0) creditors.push({ id, amt: bal });
    else if (bal < 0) debtors.push({ id, amt: -bal });
  });
  creditors.sort((a, b) => b.amt - a.amt);
  debtors.sort((a, b) => b.amt - a.amt);

  const result = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    result.push({ from: debtors[i].id, to: creditors[j].id, amt: pay });
    debtors[i].amt -= pay;
    creditors[j].amt -= pay;
    if (debtors[i].amt === 0) i++;
    if (creditors[j].amt === 0) j++;
  }
  return result;
}

// ---- Families ----
// A person may belong to a family (a free-text label on the person). Expenses are still
// split per person (per head); money summaries are grouped by family. Anyone without a
// family is their own family of 1. Family names match case/space-insensitively and a trailing
// word "family" is ignored, so "Anshu", "anshu  FAMILY" and "Anshu family" are one family.
export const normFamily = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");
export const familyCore = (s) => normFamily(s).replace(/\s+family$/i, "").toLowerCase();
export const familyKey = (p) => (normFamily(p.family) ? `f:${familyCore(p.family)}` : `p:${p.id}`);

// [{ key, name, memberIds, size, isFamily }] in the order families first appear in `people`.
export function groupFamilies(people) {
  const groups = new Map();
  people.forEach((p) => {
    const key = familyKey(p);
    let g = groups.get(key);
    if (!g) {
      g = { key, name: normFamily(p.family) || p.name, memberIds: [], size: 0, isFamily: !!normFamily(p.family) };
      groups.set(key, g);
    }
    g.memberIds.push(p.id);
    g.size++;
  });
  return [...groups.values()];
}

// Sums per-person totals (from computeTotals) into { [familyKey]: { paid, share } }.
// Feed the result to computeSettlements to get family-to-family payments.
export function computeFamilyTotals(people, totals) {
  const out = {};
  groupFamilies(people).forEach((g) => {
    out[g.key] = { paid: 0, share: 0 };
    g.memberIds.forEach((id) => {
      if (!totals[id]) return;
      out[g.key].paid += totals[id].paid;
      out[g.key].share += totals[id].share;
    });
  });
  return out;
}
