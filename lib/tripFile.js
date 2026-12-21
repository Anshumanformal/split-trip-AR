// Portable trip file (export / import). Kept free of app imports so it can be
// unit-tested with `node --test`. The database function `import_trip` repeats
// these checks server-side; this module only gives fast, friendly feedback.
import { isCurrencyCode } from "./currency.js";
import { isCategory } from "./categories.js";

// Payments between people: settle-ups ("settlement") and money given ("transfer"). Not spending.
const pay = (e) => e.kind === "settlement" || e.kind === "transfer";

export const TRIP_FILE_FORMAT = "splittripar-trip";
export const TRIP_FILE_SCHEMA_VERSION = 1;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_PEOPLE = 50;
export const MAX_EXPENSES = 2000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_FAMILY_LENGTH = 40;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_NOTES_LENGTH = 500;
// Same normalisation as lib/calc.js (kept local so this module has no app imports).
const normFamily = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");
const familyCore = (s) => normFamily(s).replace(/\s+family$/i, "").toLowerCase();

/** Build an export object from loaded trip data ({ trip, people, expenses }). No DB/user IDs are included. */
export function buildTripExport({ trip, people, expenses }, now = new Date()) {
  const keyOf = new Map(people.map((p, i) => [p.id, `p${i + 1}`]));
  const key = (id) => {
    const k = keyOf.get(id);
    if (!k) throw new Error("This trip has an expense that refers to a missing person; refresh and try again.");
    return k;
  };
  return {
    format: TRIP_FILE_FORMAT,
    schemaVersion: TRIP_FILE_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    app: { name: "SplitTripAR" },
    trip: {
      name: trip.name,
      ...(trip.description?.trim() ? { description: trip.description.trim() } : {}),
      // Optional, added later in schemaVersion 1; files without it are in rupees.
      ...(trip.currency && trip.currency !== "INR" ? { currency: trip.currency } : {}),
    },
    people: people.map((p) => {
      const family = normFamily(p.family);
      return { key: key(p.id), name: p.name, ...(family ? { family } : {}) };
    }),
    expenses: [...expenses]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((e) => ({
        description: e.description,
        amount: e.amount,
        date: e.date,
        paidBy: key(e.paidBy),
        split: e.shares
          ? {
            type: "exact", shares: Object.fromEntries(Object.entries(e.shares).map(([id, amt]) => [key(id), amt])),
            // Optional, added later in schemaVersion 1: how the amounts were entered.
            ...(e.splitMode !== "equal" && e.splitWeights
              ? { mode: e.splitMode || "exact", weights: Object.fromEntries(Object.entries(e.splitWeights).map(([id, w]) => [key(id), w])) }
              : {}),
          }
          : { type: "equal", among: e.splitAmong.map(key) },
        addedVia: e.addedVia,
        ...(e.kind === "settlement" || e.kind === "transfer" ? { kind: e.kind } : {}),
        // Optional, added later in schemaVersion 1; omitted when uncategorised.
        ...(!pay(e) && isCategory(e.category) ? { category: e.category } : {}),
        ...(e.notes?.trim() ? { notes: e.notes.trim() } : {}),
        // Optional: paid in another currency; `amount` is already converted.
        ...(e.originalCurrency ? { original: { amount: e.originalAmount, currency: e.originalCurrency, rate: e.conversionRate } } : {}),
        createdAt: Number.isFinite(e.createdAt) ? new Date(e.createdAt).toISOString() : undefined,
      })),
  };
}

export function tripFileName(tripName, now = new Date()) {
  const slug = tripName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return `splittripar-${slug}-${local}.json`;
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v, min, max) => typeof v === "string" && v.trim().length >= min && v.trim().length <= max;
const cents = (n) => Math.round(n * 100);
// Exact: at most 2 decimals and fits the DB's numeric(12,2).
const isMoney = (n) => typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1e10 && Math.round(n * 100) / 100 === n;

function isValidDate(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= "2000-01-01" && s <= "2100-12-31";
}

/**
 * Parse and validate trip-file text. Returns { data, preview } or throws an Error
 * with a user-friendly message.
 */
export function parseTripFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file isn't valid JSON. Choose a trip file exported from SplitTripAR.");
  }
  if (!isObj(data) || data.format !== TRIP_FILE_FORMAT) {
    throw new Error("This isn't a SplitTripAR trip file.");
  }
  if (data.schemaVersion !== TRIP_FILE_SCHEMA_VERSION) {
    throw new Error(`Unsupported trip file version (${JSON.stringify(data.schemaVersion)}). This app supports version ${TRIP_FILE_SCHEMA_VERSION}.`);
  }
  if (!isObj(data.trip) || !isStr(data.trip.name, 1, 60)) throw new Error("The trip name is missing or invalid (1–60 characters).");
  // Optional, added later in schemaVersion 1.
  if (data.trip.description !== undefined && data.trip.description !== null
      && (typeof data.trip.description !== "string" || data.trip.description.trim().length > MAX_DESCRIPTION_LENGTH)) {
    throw new Error(`The trip description must be text of at most ${MAX_DESCRIPTION_LENGTH} characters.`);
  }
  if (data.trip.currency !== undefined && !isCurrencyCode(data.trip.currency)) {
    throw new Error("The trip currency is invalid (use a 3-letter code like INR).");
  }
  const currency = data.trip.currency || "INR";
  if (!Array.isArray(data.people) || !Array.isArray(data.expenses)) throw new Error("The file is missing the people or expenses list.");
  if (data.people.length > MAX_PEOPLE) throw new Error(`A trip can have at most ${MAX_PEOPLE} people.`);
  if (data.expenses.length > MAX_EXPENSES) throw new Error(`A trip can have at most ${MAX_EXPENSES} expenses.`);

  const keys = new Set();
  const names = new Set();
  data.people.forEach((p, i) => {
    const where = `Person #${i + 1}`;
    if (!isObj(p) || !isStr(p.key, 1, 100)) throw new Error(`${where}: missing key.`);
    if (!isStr(p.name, 1, 40)) throw new Error(`${where}: name must be 1–40 characters.`);
    // Optional, added later in schemaVersion 1: files without it are still valid.
    if (p.family !== undefined && p.family !== null) {
      if (typeof p.family !== "string") throw new Error(`${where}: family must be text.`);
      const family = normFamily(p.family);
      if (family.length > MAX_FAMILY_LENGTH) throw new Error(`${where}: family name must be at most ${MAX_FAMILY_LENGTH} characters.`);
      // The file data is sent to the server as-is, so pass the cleaned value on.
      if (family) p.family = family;
      else delete p.family;
    }
    if (keys.has(p.key)) throw new Error(`${where}: duplicate key "${p.key}".`);
    const n = p.name.trim().toLowerCase();
    if (names.has(n)) throw new Error(`${where}: duplicate name "${p.name.trim()}".`);
    keys.add(p.key);
    names.add(n);
  });

  let totalCents = 0;
  let from = null;
  let to = null;
  let categorised = 0;
  data.expenses.forEach((e, i) => {
    const where = `Expense #${i + 1}`;
    if (!isObj(e)) throw new Error(`${where}: invalid entry.`);
    if (!isStr(e.description, 1, 80)) throw new Error(`${where}: description must be 1–80 characters.`);
    if (!isMoney(e.amount)) throw new Error(`${where}: invalid amount.`);
    if (!isValidDate(e.date)) throw new Error(`${where}: invalid date.`);
    if (!keys.has(e.paidBy)) throw new Error(`${where}: the payer isn't in the people list.`);
    if (e.addedVia !== undefined && e.addedVia !== "owner" && e.addedVia !== "link") throw new Error(`${where}: invalid "addedVia".`);
    if (e.kind !== undefined && e.kind !== "expense" && !pay(e)) throw new Error(`${where}: invalid "kind".`);
    if (e.notes !== undefined && e.notes !== null && (typeof e.notes !== "string" || e.notes.trim().length > MAX_NOTES_LENGTH)) {
      throw new Error(`${where}: notes must be text of at most ${MAX_NOTES_LENGTH} characters.`);
    }
    if (e.original !== undefined && e.original !== null) {
      const o = e.original;
      if (!isObj(o) || !(typeof o.amount === "number" && o.amount > 0 && o.amount < 1e12 && cents(o.amount) / 100 === o.amount)
          || !isCurrencyCode(o.currency) || !(typeof o.rate === "number" && o.rate > 0 && o.rate <= 1e6)) {
        throw new Error(`${where}: invalid original amount.`);
      }
      if (o.currency === currency) throw new Error(`${where}: the original currency is the trip's currency.`);
      if (pay(e)) throw new Error(`${where}: payments are recorded in the trip's currency.`);
      if (Math.abs(cents(e.amount) - o.amount * o.rate * 100) > 1.000001) throw new Error(`${where}: the amount doesn't match the original amount times the rate.`);
    }
    // Optional: older files have no category. null means uncategorised.
    if (e.category !== undefined && e.category !== null) {
      if (!isCategory(e.category)) throw new Error(`${where}: invalid category.`);
      if (pay(e)) throw new Error(`${where}: payments have no category.`);
    }
    const s = e.split;
    if (!isObj(s)) throw new Error(`${where}: missing split.`);
    if (s.type === "equal") {
      if (!Array.isArray(s.among) || !s.among.length) throw new Error(`${where}: select at least one person to split with.`);
      if (!s.among.every((k) => keys.has(k))) throw new Error(`${where}: the split includes someone who isn't in the people list.`);
      if (new Set(s.among).size !== s.among.length) throw new Error(`${where}: the split lists the same person more than once.`);
    } else if (s.type === "exact") {
      if (!isObj(s.shares) || !Object.keys(s.shares).length) throw new Error(`${where}: missing split amounts.`);
      let sum = 0;
      for (const [k, v] of Object.entries(s.shares)) {
        if (!keys.has(k)) throw new Error(`${where}: the split includes someone who isn't in the people list.`);
        if (!isMoney(v)) throw new Error(`${where}: invalid split amount.`);
        sum += cents(v);
      }
      if (sum !== cents(e.amount)) throw new Error(`${where}: split amounts don't add up to the total.`);
      if (s.mode !== undefined && !["exact", "shares", "percent"].includes(s.mode)) throw new Error(`${where}: unknown split mode.`);
      if (s.weights !== undefined && s.weights !== null) {
        if (!isObj(s.weights)) throw new Error(`${where}: invalid split weights.`);
        const wk = Object.keys(s.weights);
        if (wk.length !== Object.keys(s.shares).length || !wk.every((k) => k in s.shares)) throw new Error(`${where}: split weights must list the same people as the amounts.`);
        if (!Object.values(s.weights).every((w) => typeof w === "number" && w > 0 && Number.isFinite(w))) throw new Error(`${where}: invalid split weight.`);
        const wsum = cents(Object.values(s.weights).reduce((a, w) => a + w, 0));
        if (s.mode === "percent" && wsum !== 10000) throw new Error(`${where}: percentages must add up to 100.`);
        if ((s.mode ?? "exact") === "exact" && (!e.original || wsum !== cents(e.original.amount))) throw new Error(`${where}: invalid split weights.`);
      } else if (s.mode === "shares" || s.mode === "percent") {
        throw new Error(`${where}: missing split weights.`);
      }
    } else {
      throw new Error(`${where}: unknown split type.`);
    }
    if (pay(e)) {
      if (s.type !== "equal" || s.among.length !== 1 || s.among[0] === e.paidBy) throw new Error(`${where}: a payment must go from one person to one other person.`);
      return; // paybacks and money given aren't spending
    }
    totalCents += cents(e.amount);
    if (e.category) categorised += 1;
    if (!from || e.date < from) from = e.date;
    if (!to || e.date > to) to = e.date;
  });

  return {
    data,
    preview: {
      name: data.trip.name.trim(),
      description: typeof data.trip.description === "string" ? data.trip.description.trim() : "",
      currency,
      people: data.people.map((p) => p.name.trim()),
      families: previewFamilies(data.people),
      expenseCount: data.expenses.filter((e) => !pay(e)).length,
      categorised,
      total: totalCents / 100,
      from,
      to,
      exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : null,
    },
  };
}

// [{ name, people: [names], isFamily }]: people grouped by family (like lib/calc.js familyKey),
// in first-appearance order. People without a family are a group of their own.
function previewFamilies(people) {
  const groups = new Map();
  people.forEach((p, i) => {
    const family = normFamily(p.family);
    const k = family ? `f:${familyCore(family)}` : `p:${i}`;
    if (!groups.has(k)) groups.set(k, { name: family || p.name.trim(), people: [], isFamily: !!family });
    groups.get(k).people.push(p.name.trim());
  });
  return [...groups.values()];
}
