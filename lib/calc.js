// All maths in paise (integer cents) to avoid floating point drift.

// Recorded paybacks ("Mark as paid") count towards balances but aren't spending.
export const isPayment = (e) => e.kind === "settlement";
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
