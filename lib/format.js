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

export function prettyDate(iso) {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function toCents(v) {
  return Math.round((parseFloat(v) || 0) * 100);
}

// True when an amount typed by the user has no more than 2 decimals (trailing zeros don't count).
export function hasAtMost2Decimals(v) {
  const m = String(v ?? "").trim().match(/\.(\d+)$/);
  return !m || m[1].replace(/0+$/, "").length <= 2;
}
