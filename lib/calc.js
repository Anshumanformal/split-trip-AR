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

// ---- Inside a family ----
// Family members can owe each other too (e.g. two brothers who keep their money separate).
// A member's in-family balance is their own net (paid minus share) after the family's balance
// with other families is taken out: what the family gets from other families goes to its members
// who are owed, and what it owes is paid by its members who owe, in proportion to their amounts.
// The in-family balances of a family add up to 0. Returns { [personId]: paise } for members of
// families of 2 or more.
export function withinFamilyBalances(people, totals) {
  const out = {};
  groupFamilies(people).forEach((g) => {
    if (g.size < 2) return;
    const ids = g.memberIds.filter((id) => totals[id]);
    const net = Object.fromEntries(ids.map((id) => [id, totals[id].paid - totals[id].share]));
    const fam = ids.reduce((s, id) => s + net[id], 0);
    const side = ids.filter((id) => (fam > 0 ? net[id] > 0 : net[id] < 0));
    const sideSum = side.reduce((s, id) => s + Math.abs(net[id]), 0);
    const off = Object.fromEntries(ids.map((id) => [id, 0]));
    if (fam !== 0) {
      const f = Math.abs(fam);
      let left = f;
      side.forEach((id) => { off[id] = Math.floor((Math.abs(net[id]) * f) / sideSum); left -= off[id]; });
      for (const id of side) {
        if (!left) break;
        if (off[id] < Math.abs(net[id])) { off[id]++; left--; }
      }
    }
    ids.forEach((id) => { out[id] = net[id] - Math.sign(fam) * off[id]; });
  });
  return out;
}

// Suggested payments between members of the same family: [{ family, from, to, amt }].
export function withinFamilySettlements(people, totals) {
  const bal = withinFamilyBalances(people, totals);
  const famOf = new Map(people.map((p) => [p.id, familyKey(p)]));
  const byFam = new Map();
  Object.entries(bal).forEach(([id, b]) => {
    const k = famOf.get(id);
    if (!byFam.has(k)) byFam.set(k, {});
    byFam.get(k)[id] = { paid: Math.max(b, 0), share: Math.max(-b, 0) };
  });
  return [...byFam].flatMap(([family, t]) => computeSettlements(t).map((s) => ({ family, ...s })));
}

// Families that settle inside too: two of their members have a payment (paid back or money given)
// between them. Their members must be square with each other before the trip counts as settled.
export function trackedFamilies(people, expenses) {
  const famOf = new Map(people.map((p) => [p.id, familyKey(p)]));
  const out = new Set();
  expenses.forEach((e) => {
    if (!isPayment(e)) return;
    const to = e.splitAmong?.[0];
    const k = famOf.get(e.paidBy);
    if (k && to !== e.paidBy && famOf.get(to) === k && k.startsWith("f:")) out.add(k);
  });
  return out;
}

// Everything still to settle: family-to-family payments, plus in-family payments split into
// required (families that settle inside) and optional (other families, e.g. parents and kids).
export function settleUp(people, expenses) {
  const totals = computeTotals(people, expenses);
  const families = computeSettlements(computeFamilyTotals(people, totals));
  const tracked = trackedFamilies(people, expenses);
  const within = withinFamilySettlements(people, totals);
  return {
    families,
    within: within.filter((s) => tracked.has(s.family)),
    optional: within.filter((s) => !tracked.has(s.family)),
    inFamily: withinFamilyBalances(people, totals),
    tracked,
    settled: !families.length && !within.some((s) => tracked.has(s.family)),
  };
}

// Who records a family's payment to or from another family: the member who owes the most
// (paying family) or is owed the most (receiving family), else its first member.
export function familyMember(people, totals, key, paying) {
  const ids = groupFamilies(people).find((g) => g.key === key)?.memberIds ?? [];
  const net = (id) => (totals[id] ? totals[id].paid - totals[id].share : 0);
  const best = [...ids].sort((a, b) => (paying ? net(a) - net(b) : net(b) - net(a)))[0];
  return best ?? ids[0];
}
