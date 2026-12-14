export function money(n) {
  return "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
