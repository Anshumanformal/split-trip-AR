// Converts a Splitwise group export ("Export as spreadsheet", CSV) into a SplitTripAR trip file,
// which is then validated and imported like any other trip file. Pure, for `node --test`.
//
// Splitwise's CSV: Date,Description,Category,Cost,Currency,<one column per person>, where each
// person's cell is what they paid minus their share (so a row's cells add up to 0), followed by a
// "Total balance" row. Payments have the category "Payment".
import { TRIP_FILE_FORMAT, TRIP_FILE_SCHEMA_VERSION } from "./tripFile.js";
import { isCurrencyCode } from "./currency.js";

const FIXED = ["date", "description", "category", "cost", "currency"];
const MONEY_RE = /^-?\d+(\.\d+)?$/;

// Minimal RFC 4180 parser: quoted cells, "" escapes, CRLF or LF.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function looksLikeSplitwise(text) {
  const first = parseCsv(text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] || "")[0] || [];
  return FIXED.every((h, i) => (first[i] || "").trim().toLowerCase() === h);
}

const toCents = (s, where, what) => {
  const v = String(s ?? "").trim().replace(/,/g, "");
  if (!MONEY_RE.test(v)) throw new Error(`${where}: the ${what} "${String(s ?? "").trim()}" isn't a number.`);
  return Math.round(Number(v) * 100);
};

export function splitwiseCategory(name) {
  const c = String(name || "").trim().toLowerCase();
  if (!c || c === "general") return null;
  if (/grocer/.test(c)) return "groceries";
  if (/dining|food|drink|liquor|restaurant/.test(c)) return "food";
  if (/hotel|lodg|accommodation|rent/.test(c)) return "stay";
  if (/bus|train|car\b|gas|fuel|parking|plane|taxi|transport|bicycle/.test(c)) return "transport";
  if (/game|movie|music|sport|entertainment/.test(c)) return "activities";
  if (/cloth|gift|electronic|furniture|household|shopping/.test(c)) return "shopping";
  return "other";
}

// "goa-trip_2024-01-10_export.csv" -> "Goa trip"
export function tripNameFromFile(fileName) {
  const base = String(fileName || "").replace(/\.[^.]*$/, "").replace(/_?\d{4}-\d{2}-\d{2}_export$/i, "").replace(/_export$/i, "");
  const name = base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim();
  return name ? name[0].toUpperCase() + name.slice(1) : "Splitwise import";
}

const money = (c) => c / 100;

// Pair payers with debtors (largest first) so every amount is exact in cents.
function pairUp(payers, debtors) {
  const out = payers.map(() => []);
  const left = debtors.map((d) => d.amt);
  let j = 0;
  payers.forEach((p, i) => {
    let need = p.amt;
    while (need > 0 && j < debtors.length) {
      const take = Math.min(need, left[j]);
      out[i].push({ key: debtors[j].key, amt: take });
      need -= take;
      left[j] -= take;
      if (left[j] === 0) j++;
    }
  });
  return out;
}

/** Returns { data (a trip file object), warnings: [text] }. Throws with a readable message on bad input. */
export function splitwiseToTrip(text, fileName = "") {
  const rows = parseCsv(String(text).replace(/^\uFEFF/, "")).map((r) => r.map((c) => c.trim()));
  const header = rows[0] || [];
  if (!FIXED.every((h, i) => (header[i] || "").toLowerCase() === h)) {
    if ((header[3] || "").toLowerCase() === "type") throw new Error("This is a SplitTripAR spreadsheet. To import a trip, use its Trip file (.json) export instead.");
    throw new Error("This isn't a Splitwise export. In Splitwise, open the group and choose Export as spreadsheet.");
  }
  const names = header.slice(5);
  if (!names.length || names.some((n) => !n)) throw new Error("The Splitwise file has no people columns.");

  const people = [];
  const seen = new Set();
  names.forEach((n, i) => {
    let name = n.replace(/\s+/g, " ").slice(0, 40).trim();
    for (let k = 2; seen.has(name.toLowerCase()); k++) name = `${n.slice(0, 36).trim()} (${k})`;
    seen.add(name.toLowerCase());
    people.push({ key: `p${i + 1}`, name });
  });

  const expenses = [];
  const warnings = [];
  const currencies = new Set();
  let skipped = 0;
  let multi = 0;
  rows.slice(1).forEach((r, idx) => {
    const where = `Row ${idx + 2}`;
    if (r.every((c) => c === "")) return;
    if (/^total balance$/i.test(r[1] || "")) return;
    const [date, rawDesc, rawCategory, cost, cur] = r;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error(`${where}: the date "${date || ""}" isn't in YYYY-MM-DD form.`);
    const currency = (cur || "").toUpperCase();
    if (!isCurrencyCode(currency)) throw new Error(`${where}: unknown currency "${cur || ""}".`);
    currencies.add(currency);
    const total = toCents(cost, where, "cost");
    const nets = names.map((_, i) => toCents(r[5 + i] || "0", where, `amount for ${names[i]}`));
    if (nets.reduce((a, b) => a + b, 0) !== 0) throw new Error(`${where}: the amounts per person don't add up to zero.`);
    const payers = nets.map((amt, i) => ({ key: people[i].key, amt })).filter((x) => x.amt > 0).sort((a, b) => b.amt - a.amt);
    const debtors = nets.map((amt, i) => ({ key: people[i].key, amt: -amt })).filter((x) => x.amt > 0).sort((a, b) => b.amt - a.amt);
    if (!payers.length) { skipped++; return; } // e.g. someone paid only for themselves: no balance changes

    const fullDesc = rawDesc.replace(/\s+/g, " ") || "Expense";
    const description = fullDesc.length > 80 ? `${fullDesc.slice(0, 79).trimEnd()}…` : fullDesc;
    const longNote = fullDesc.length > 80 ? fullDesc.slice(0, 500) : null;

    if ((rawCategory || "").toLowerCase() === "payment") {
      pairUp(payers, debtors).forEach((parts, i) => parts.forEach((d) => {
        expenses.push({ description, amount: money(d.amt), date, paidBy: payers[i].key, kind: "settlement", split: { type: "equal", among: [d.key] } });
      }));
      return;
    }
    const category = splitwiseCategory(rawCategory);
    // A refund (negative cost) can't have a payer's own share, so it's recorded like the several-payers case.
    if (payers.length === 1 && total >= 0) {
      const p = payers[0];
      const own = total - p.amt; // the payer's own share
      if (own < 0) throw new Error(`${where}: ${names[people.findIndex((x) => x.key === p.key)]} got back more than the cost.`);
      const shares = Object.fromEntries([...(own > 0 ? [[p.key, own]] : []), ...debtors.map((d) => [d.key, d.amt])]);
      const vals = Object.values(shares);
      const split = vals.every((v) => v === vals[0])
        ? { type: "equal", among: Object.keys(shares) }
        : { type: "exact", shares: Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, money(v)])) };
      expenses.push({ description, amount: money(total), date, paidBy: p.key, ...(category ? { category } : {}), ...(longNote ? { notes: longNote } : {}), split });
      return;
    }
    // Several people paid. The export only has each person's net, so record one expense per payer
    // for what the others owe them. Balances match Splitwise; the payers' own shares aren't known.
    const refund = total < 0;
    if (!refund) multi++;
    const note = (refund
      ? `From Splitwise: ${fullDesc} was a refund of ${currency} ${money(-total).toFixed(2)}. Recorded as what the others owe ${people.find((x) => x.key === payers[0].key).name}, so balances match Splitwise.`
      : `From Splitwise: ${fullDesc} cost ${currency} ${money(total).toFixed(2)} in total, paid by several people. Recorded as one expense per payer for what the others owe them.`).slice(0, 500);
    pairUp(payers, debtors).forEach((parts, i) => {
      const amt = parts.reduce((a, d) => a + d.amt, 0);
      expenses.push({
        description, amount: money(amt), date, paidBy: payers[i].key, ...(category ? { category } : {}), notes: note,
        split: parts.length === 1 || parts.every((d) => d.amt === parts[0].amt)
          ? { type: "equal", among: parts.map((d) => d.key) }
          : { type: "exact", shares: Object.fromEntries(parts.map((d) => [d.key, money(d.amt)])) },
      });
    });
  });

  if (currencies.size > 1) throw new Error(`This Splitwise group uses several currencies (${[...currencies].join(", ")}). SplitTripAR trips have one currency, so convert them in Splitwise first.`);
  if (!expenses.length) throw new Error("This Splitwise file has no expenses to import.");
  if (skipped) warnings.push(`${skipped} expense${skipped === 1 ? "" : "s"} that didn't change anyone's balance (for example someone paying only for themselves) ${skipped === 1 ? "was" : "were"} skipped, because Splitwise's export doesn't say who paid.`);
  if (multi) warnings.push(`${multi} expense${multi === 1 ? " was" : "s were"} paid by several people. Each is recorded as one expense per payer for what the others owe them, so balances match Splitwise but the total spent is lower.`);

  return {
    data: {
      format: TRIP_FILE_FORMAT,
      schemaVersion: TRIP_FILE_SCHEMA_VERSION,
      trip: { name: tripNameFromFile(fileName), ...(currencies.size && [...currencies][0] !== "INR" ? { currency: [...currencies][0] } : {}) },
      people,
      expenses: expenses.sort((a, b) => a.date.localeCompare(b.date)),
    },
    warnings,
  };
}
