const formatters = new Map();

// Amount with its currency symbol, always with 2 decimals. Rupees (the default) look like "₹1,234.50".
export function money(n, currency = "INR") {
  if (currency === "INR") return "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let f = formatters.get(currency);
  if (!f) {
    try {
      f = new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    } catch {
      f = { format: (v) => `${currency} ${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
    }
    formatters.set(currency, f);
  }
  return f.format(Number(n));
}

export function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Dates are shown as dd/mm/yyyy everywhere. prettyDate takes a calendar date ("2026-12-03").
export function prettyDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

const pad = (n) => String(n).padStart(2, "0");
// A timestamp (ISO string, number or Date) as a local dd/mm/yyyy.
export function dateOf(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  return Number.isNaN(d.getTime()) ? "" : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}
// Local time like "3:05 pm".
export function timeOf(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  return Number.isNaN(d.getTime()) ? "" : `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? "am" : "pm"}`;
}
// "dd/mm/yyyy, 3:05 pm".
export const dateTimeOf = (ts) => (dateOf(ts) ? `${dateOf(ts)}, ${timeOf(ts)}` : "");

// Parses what someone typed as a date: dd/mm/yyyy (also d/m/yyyy, with / - . or spaces).
// Returns "yyyy-mm-dd", or null if it isn't a real date.
export function parseDate(text) {
  const t = String(text ?? "").trim();
  const isoIn = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t); // pasted yyyy-mm-dd
  const m = isoIn ? [null, isoIn[3], isoIn[2], isoIn[1]] : /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/.exec(t) || /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (!m) return null;
  const iso = `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  const d = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

export function toCents(v) {
  return Math.round((parseFloat(v) || 0) * 100);
}

// True when an amount typed by the user has no more than 2 decimals (trailing zeros don't count).
export function hasAtMost2Decimals(v) {
  const m = String(v ?? "").trim().match(/\.(\d+)$/);
  return !m || m[1].replace(/0+$/, "").length <= 2;
}

// Tidies a date as it's typed: keeps digits and separators, and adds the "/" after a
// two-digit day or month so phones with a number pad never need to type it.
export function typingDate(prev, next) {
  const iso = String(next ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return prettyDate(iso);
  let t = String(next ?? "").replace(/[^\d/.\- ]/g, "").replace(/[.\- ]/g, "/").slice(0, 10);
  if (/^\d{8}$/.test(t)) return `${t.slice(0, 2)}/${t.slice(2, 4)}/${t.slice(4)}`;
  const adding = t.length > String(prev ?? "").length;
  if (adding && (/^\d{2}$/.test(t) || /^\d{1,2}\/\d{2}$/.test(t))) t += "/";
  if (adding && /^\d{3}$/.test(t)) t = `${t.slice(0, 2)}/${t.slice(2)}`;
  if (adding && /^\d{1,2}\/\d{3}$/.test(t)) t = `${t.slice(0, -1)}/${t.slice(-1)}`;
  return t.replace(/\/{2,}/g, "/");
}
