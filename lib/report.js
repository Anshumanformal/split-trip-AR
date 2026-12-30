// Builds the combined, cross-trip analytics report from already-loaded trips.
// Pure data only (no UI, no PDF). Money is summed in paise and returned in rupees.
import { computeFamilyTotals, computeSettlements, computeTotals, familyKey, groupFamilies, isPayment, settleUp } from "./calc.js";
import { categoryBreakdown, categoryLabel, isCategory } from "./categories.js";
import { prettyDate } from "./format.js";

const cents = (n) => Math.round(n * 100);
const rupees = (c) => c / 100;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// dd/mm/yyyy, like the rest of the app.
export function formatDate(iso) {
  return prettyDate(iso) || "-";
}

export function dateRange(from, to) {
  if (!from) return "No expenses";
  return from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`;
}

function daysBetween(from, to) {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000) + 1;
}

const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// "5 people in 2 families" when the trip uses families, otherwise "5 people".
export function headcountLabel(people, groups, hasFamilies) {
  return `${plural(people, "person", "people")}${hasFamilies ? ` in ${plural(groups, "family", "families")}` : ""}`;
}

function tripSection(t) {
  const names = Object.fromEntries(t.people.map((p) => [p.id, p.name]));
  const nameOf = (id) => names[id] ?? "(removed)";
  // Money is grouped by family; anyone without a family is a family of 1 (shown by their own name).
  const groups = groupFamilies(t.people);
  const groupOf = new Map(t.people.map((p) => [p.id, familyKey(p)]));
  const groupName = Object.fromEntries(groups.map((g) => [g.key, g.name]));
  const familyName = (key) => groupName[key] ?? "(removed)";
  const hasFamilies = groups.some((g) => g.isFamily);
  // "Asha (Sharma)" for family members, so it's clear which family paid.
  const payerLabel = (id) => {
    const p = t.people.find((x) => x.id === id);
    if (!p) return "(removed)";
    const g = groups.find((x) => x.key === groupOf.get(id));
    return g?.isFamily ? `${p.name} (${g.name})` : p.name;
  };
  // Paid/share/spending use real expenses only; the net balance and settle-up also
  // count recorded paybacks, so they show what is still owed.
  const spend = t.expenses.filter((e) => !isPayment(e));
  const totals = computeFamilyTotals(t.people, computeTotals(t.people, spend));
  const balanceTotals = computeFamilyTotals(t.people, computeTotals(t.people, t.expenses));
  // Family-to-family payments, then payments inside families that settle inside (between people).
  const settlements = [
    ...computeSettlements(balanceTotals).map((s) => ({ from: familyName(s.from), to: familyName(s.to), amt: s.amt })),
    ...settleUp(t.people, t.expenses).within.map((s) => ({ from: payerLabel(s.from), to: payerLabel(s.to), amt: s.amt })),
  ];
  const totalC = spend.reduce((s, e) => s + cents(e.amount), 0);
  const payments = t.expenses.filter((e) => e.kind === "settlement");
  const given = t.expenses.filter((e) => e.kind === "transfer");
  const paidBackC = payments.reduce((s, e) => s + cents(e.amount), 0);
  const dates = spend.map((e) => e.date).sort();
  const from = dates[0] || null;
  const to = dates[dates.length - 1] || null;

  const balances = groups
    .map((g) => ({
      name: g.name, size: g.size, isFamily: g.isFamily, members: g.memberIds.map(nameOf),
      paid: totals[g.key].paid, share: totals[g.key].share,
      net: balanceTotals[g.key].paid - balanceTotals[g.key].share,
    }))
    .sort((a, b) => b.paid - a.paid || a.name.localeCompare(b.name));

  const expenses = spend.map((e) => ({
    trip: t.name, description: e.description, amount: e.amount, date: e.date,
    paidBy: payerLabel(e.paidBy), split: e.shares ? ({ shares: "Shares", percent: "Percent" }[e.splitMode] ?? "Amounts") : `Equal (${e.splitAmong.length})`,
    category: categoryLabel(e.category),
  }));

  // Recorded paybacks are person to person; reports show them between families
  // (or between the two people, when both are in the same family).
  const paybacks = payments.map((e) => {
    const to = e.shares ? Object.keys(e.shares)[0] : e.splitAmong?.[0];
    const same = groupOf.get(e.paidBy) && groupOf.get(e.paidBy) === groupOf.get(to);
    return same
      ? { from: payerLabel(e.paidBy), to: payerLabel(to), amt: cents(e.amount), date: e.date }
      : { from: familyName(groupOf.get(e.paidBy)), to: familyName(groupOf.get(to)), amt: cents(e.amount), date: e.date };
  });

  // Money given between people (loans, advances): shown person to person.
  const transfers = given.map((e) => ({ from: payerLabel(e.paidBy), to: payerLabel(e.splitAmong?.[0]), amt: cents(e.amount), date: e.date, description: e.description }));

  const peopleCount = t.people.length;
  return {
    id: t.id, name: t.name, description: t.description || "", isLocked: Boolean(t.isLocked), from, to,
    days: from ? daysBetween(from, to) : 0,
    peopleCount, familyCount: groups.length, hasFamilies,
    headcount: headcountLabel(peopleCount, groups.length, hasFamilies),
    expenseCount: spend.length,
    totalC, paidBackC,
    // Everyone counts as one head, family or not.
    perHeadC: peopleCount ? Math.round(totalC / peopleCount) : 0,
    perPersonC: peopleCount ? Math.round(totalC / peopleCount) : 0,
    avgExpenseC: spend.length ? Math.round(totalC / spend.length) : 0,
    outstandingC: settlements.reduce((s, x) => s + x.amt, 0),
    balances,
    settlements,
    paybacks,
    transfers,
    topExpenses: [...expenses].sort((a, b) => b.amount - a.amount).slice(0, 5),
    expenses,
    // Spending per category (Uncategorised included); hasCategories is false until an expense has one.
    categories: categoryBreakdown(spend),
    hasCategories: spend.some((e) => isCategory(e.category)),
  };
}

// Buckets by month, or by day when the whole report spans 31 days or fewer.
function timeline(expenses) {
  if (!expenses.length) return { unit: "month", buckets: [] };
  const dates = expenses.map((e) => e.date).sort();
  const byDay = daysBetween(dates[0], dates[dates.length - 1]) <= 31;
  const keyOf = (d) => (byDay ? d : d.slice(0, 7));
  const map = new Map();
  for (const e of expenses) {
    const k = keyOf(e.date);
    const b = map.get(k) || { key: k, amountC: 0, count: 0 };
    b.amountC += cents(e.amount);
    b.count += 1;
    map.set(k, b);
  }
  // Fill gaps so the chart shows quiet periods too.
  const out = [];
  if (byDay) {
    for (let t = Date.parse(dates[0] + "T00:00:00Z"); t <= Date.parse(dates[dates.length - 1] + "T00:00:00Z"); t += 86400000) {
      const k = new Date(t).toISOString().slice(0, 10);
      out.push(map.get(k) || { key: k, amountC: 0, count: 0 });
    }
  } else {
    let [y, m] = dates[0].slice(0, 7).split("-").map(Number);
    const end = dates[dates.length - 1].slice(0, 7);
    for (;;) {
      const k = `${y}-${String(m).padStart(2, "0")}`;
      out.push(map.get(k) || { key: k, amountC: 0, count: 0 });
      if (k === end) break;
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  }
  return {
    unit: byDay ? "day" : "month",
    buckets: out.map((b) => ({
      ...b,
      label: byDay ? dayLabel(b.key) : `${MONTHS[Number(b.key.slice(5, 7)) - 1]} ${b.key.slice(2, 4)}`,
      long: byDay ? formatDate(b.key) : `${MONTHS[Number(b.key.slice(5, 7)) - 1]} ${b.key.slice(0, 4)}`,
    })),
  };
}

// kind "trip" = a single trip's report; "combined" = several trips, built only on demand.
export function buildCombinedReport(trips, { generatedAt = new Date(), kind = "combined" } = {}) {
  // Amounts in different currencies can't be added up, so a report covers one currency.
  const currencies = [...new Set(trips.map((t) => t.currency || "INR"))];
  if (currencies.length > 1) throw new Error(`These trips use different currencies (${currencies.join(", ")}). Pick trips with the same currency.`);
  const currency = currencies[0] || "INR";
  const sections = trips.map(tripSection).sort((a, b) => b.totalC - a.totalC || a.name.localeCompare(b.name));
  const all = sections.flatMap((s) => s.expenses);
  const totalC = sections.reduce((s, t) => s + t.totalC, 0);
  const dates = all.map((e) => e.date).sort();

  // Each trip has its own people, so families (and people without one, by their own
  // name) are matched across trips by display name, case/space-insensitive.
  const norm = (n) => n.trim().toLowerCase().replace(/\s+/g, " ");
  const families = new Map();
  for (const s of sections) {
    for (const b of s.balances) {
      const key = norm(b.name);
      const f = families.get(key) || { name: b.name.trim().replace(/\s+/g, " "), isFamily: false, size: 0, trips: 0, paid: 0, share: 0, net: 0 };
      f.trips += 1; f.paid += b.paid; f.share += b.share; f.net += b.net;
      f.isFamily = f.isFamily || b.isFamily;
      f.size = Math.max(f.size, b.size);
      families.set(key, f);
    }
  }
  const familyRows = [...families.values()].sort((a, b) => b.paid - a.paid || a.name.localeCompare(b.name));
  // Distinct people across trips, matched by name.
  const personNames = new Set(trips.flatMap((t) => t.people.map((p) => norm(p.name))));
  const hasFamilies = sections.some((t) => t.hasFamilies);

  const outstandingC = sections.reduce((s, t) => s + t.outstandingC, 0);
  const withSpend = sections.filter((s) => s.totalC > 0);
  const largest = [...all].sort((a, b) => b.amount - a.amount)[0] || null;
  const tl = timeline(all);
  const categories = categoryBreakdown(trips.flatMap((t) => t.expenses));
  const hasCategories = sections.some((t) => t.hasCategories);

  const insights = [];
  if (kind === "trip" && sections[0]?.expenseCount) {
    const t = sections[0];
    insights.push(`${t.expenseCount} expense${t.expenseCount === 1 ? "" : "s"} over ${t.days} day${t.days === 1 ? "" : "s"}, shared by ${t.headcount}.`);
  } else if (kind !== "trip" && withSpend.length) {
    const top = withSpend[0];
    insights.push(withSpend.length > 1
      ? `${top.name} was the most expensive trip at ${pct(top.totalC, totalC)}% of all spending.`
      : `${top.name} accounts for all of the spending in this report.`);
    if (hasFamilies) insights.push(`Spending was shared by ${headcountLabel(personNames.size, familyRows.length, true)} (matched by name across trips).`);
  }
  if (familyRows.length && familyRows[0].paid > 0) {
    const p = familyRows[0];
    const across = kind === "trip" ? "" : ` across ${p.trips} trip${p.trips === 1 ? "" : "s"}`;
    const who = p.isFamily ? `${p.name} (family of ${p.size})` : p.name;
    insights.push(`${who} paid the most, ${pct(p.paid, totalC)}% of the total${across}.`);
  }
  if (largest) {
    const where = kind === "trip" ? "" : ` on ${largest.trip}`;
    insights.push(`The largest single expense was "${largest.description}"${where} (${formatDate(largest.date)}).`);
  }
  if (tl.buckets.length > 1) {
    const peak = [...tl.buckets].sort((a, b) => b.amountC - a.amountC)[0];
    insights.push(`Spending peaked ${tl.unit === "day" ? "on" : "in"} ${peak.long}, with ${peak.count} expense${peak.count === 1 ? "" : "s"}.`);
  }
  const topCategory = categories.find((c) => c.key !== null);
  if (hasCategories && topCategory) {
    insights.push(`${topCategory.label} was the biggest category, ${topCategory.pct}% of spending (${topCategory.count} expense${topCategory.count === 1 ? "" : "s"}).`);
  }
  const unsettled = sections.filter((s) => s.outstandingC > 0);
  if (kind === "trip") {
    const n = sections[0]?.settlements.length || 0;
    insights.push(n ? `${n} payment${n === 1 ? " is" : "s are"} needed${sections[0].hasFamilies ? " between families" : ""} to settle this trip.` : sections[0]?.expenseCount ? "This trip is fully settled." : "No expenses have been recorded yet.");
    const back = sections[0]?.paidBackC || 0;
    if (back) insights.push(`${currency === "INR" ? "Rs" : currency} ${(back / 100).toLocaleString(currency === "INR" ? "en-IN" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} has already been paid back between ${sections[0].hasFamilies ? "families" : "people"}.`);
  } else insights.push(unsettled.length
    ? `${unsettled.length} of ${sections.length} trip${sections.length === 1 ? " is" : "s are"} not yet settled.`
    : "Every trip in this report is fully settled.");

  return {
    kind,
    generatedAt,
    summary: {
      trips: sections.length,
      openTrips: sections.filter((s) => !s.isLocked).length,
      lockedTrips: sections.filter((s) => s.isLocked).length,
      expenses: all.length,
      people: personNames.size,
      families: familyRows.length,
      hasFamilies,
      totalC,
      avgTripC: sections.length ? Math.round(totalC / sections.length) : 0,
      avgExpenseC: all.length ? Math.round(totalC / all.length) : 0,
      outstandingC,
      settledTrips: sections.length - unsettled.length,
      from: dates[0] || null,
      to: dates[dates.length - 1] || null,
      largest,
    },
    currency,
    insights,
    trips: sections.map((s) => ({ ...s, sharePct: pct(s.totalC, totalC) })),
    timeline: tl,
    // Across all trips in the report; rows as in lib/categories.js categoryBreakdown.
    categories,
    hasCategories,
    // Rows are families (a person without a family is a family of 1). `people` is kept as an alias.
    families: familyRows,
    people: familyRows,
    topExpenses: [...all].sort((a, b) => b.amount - a.amount).slice(0, 10),
  };
}

export { rupees, pct };

export function buildTripReport(trip, opts = {}) {
  return buildCombinedReport([trip], { ...opts, kind: "trip" });
}

const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86400000;
const utc = (iso) => Date.parse(iso + "T00:00:00Z");
const isoOf = (t) => new Date(t).toISOString().slice(0, 10);
// Short axis label: dd/mm (the year is in the title).
function dayLabel(iso) {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}
// Monday on or before the given date.
const weekStart = (iso) => { const t = utc(iso); return isoOf(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS); };
const monthIndex = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

/**
 * Buckets expenses (rupee amounts, ISO dates) for the spending chart. Picks the finest
 * granularity (day -> week -> month -> year) whose buckets cover the whole date range
 * within maxBuckets, filling gaps with zeros, so bucket values always add up to the total.
 * Callers pass spending only (no paybacks).
 */
export function spendingSeries(expenses, maxBuckets = 12) {
  if (!expenses.length) return [];
  const limit = Math.max(1, Math.floor(maxBuckets) || 1);
  const dates = expenses.map((e) => e.date).sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const multiYear = first.slice(0, 4) !== last.slice(0, 4);

  const units = {
    day: {
      key: (iso) => iso,
      count: () => Math.round((utc(last) - utc(first)) / DAY_MS) + 1,
      nth: (i) => isoOf(utc(first) + i * DAY_MS),
      label: dayLabel,
      title: (k) => formatDate(k),
    },
    week: {
      key: weekStart,
      count: () => Math.round((utc(weekStart(last)) - utc(weekStart(first))) / (7 * DAY_MS)) + 1,
      nth: (i) => isoOf(utc(weekStart(first)) + i * 7 * DAY_MS),
      label: dayLabel,
      title: (k) => `Week of ${formatDate(k)}`,
    },
    month: {
      key: (iso) => iso.slice(0, 7),
      count: () => monthIndex(last) - monthIndex(first) + 1,
      nth: (i) => { const m = monthIndex(first) + i; return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`; },
      label: (k) => `${MONTHS[Number(k.slice(5, 7)) - 1]}${multiYear ? ` ${k.slice(2, 4)}` : ""}`,
      title: (k) => `${LONG_MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`,
    },
    year: {
      key: (iso) => iso.slice(0, 4),
      count: () => Number(last.slice(0, 4)) - Number(first.slice(0, 4)) + 1,
      nth: (i) => String(Number(first.slice(0, 4)) + i),
      label: (k) => k,
      title: (k) => k,
    },
  };
  // Years are the coarsest unit; very long ranges may still exceed the limit rather than lose data.
  const unit = ["day", "week", "month"].find((u) => units[u].count() <= limit) || "year";
  const u = units[unit];

  const sums = new Map();
  for (const e of expenses) {
    const k = u.key(e.date);
    sums.set(k, (sums.get(k) || 0) + cents(e.amount));
  }
  return Array.from({ length: u.count() }, (_, i) => {
    const k = u.nth(i);
    return { key: k, unit, value: rupees(sums.get(k) || 0), label: u.label(k), title: u.title(k) };
  });
}
