import { money } from "@/lib/format";

// Lightweight CSS charts for real data only. Values are rupees.
export function BarChart({ data, label }) {
  const max = Math.max(...data.map((d) => d.value), 0);
  return (
    <div className="bars" role="img" aria-label={`${label}: ${data.map((d) => `${d.label} ${money(d.value)}`).join(", ")}`}>
      {data.map((d) => (
        <div key={d.key ?? d.label} className="bar-col" title={`${d.title ?? d.label}: ${money(d.value)}`}>
          <div className="bar-track">
            <div className={`bar ${d.value ? "" : "zero"}`} style={{ height: max ? `${Math.max((d.value / max) * 100, d.value ? 3 : 0)}%` : "2px" }} />
          </div>
          <span className="bar-label">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function HBarList({ items, tone }) {
  const max = Math.max(...items.map((i) => i.value), 0);
  return (
    <ul className="hbars">
      {items.map((i) => (
        <li key={i.key ?? i.label}>
          <div className="hbar-head">
            <span className="truncate strong">{i.label}</span>
            <span className="tabular muted">{money(i.value)}{i.note ? ` · ${i.note}` : ""}</span>
          </div>
          <div className="hbar-track" aria-hidden="true">
            <div className={`hbar-fill ${tone || ""}`} style={{ width: max ? `${(i.value / max) * 100}%` : 0 }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

// Buckets expenses by day (short spans) or by month (long spans), filling gaps with zeros.
export function spendingSeries(expenses, maxBuckets = 12) {
  if (!expenses.length) return [];
  const dates = expenses.map((e) => e.date).sort();
  const first = new Date(dates[0] + "T00:00:00");
  const last = new Date(dates[dates.length - 1] + "T00:00:00");
  const days = Math.round((last - first) / 86400000) + 1;
  const byMonth = days > 31;
  const keyOf = (iso) => (byMonth ? iso.slice(0, 7) : iso);
  const sums = {};
  expenses.forEach((e) => (sums[keyOf(e.date)] = (sums[keyOf(e.date)] || 0) + e.amount));

  const keys = [];
  const cur = new Date(first);
  if (byMonth) cur.setDate(1);
  while (cur <= last) {
    const iso = new Date(cur.getTime() - cur.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    keys.push(keyOf(iso));
    byMonth ? cur.setMonth(cur.getMonth() + 1) : cur.setDate(cur.getDate() + 1);
  }
  return keys.slice(-maxBuckets).map((k) => {
    const d = new Date((byMonth ? k + "-01" : k) + "T00:00:00");
    return {
      key: k,
      value: Math.round((sums[k] || 0) * 100) / 100,
      label: byMonth ? d.toLocaleDateString("en-IN", { month: "short" }) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      title: byMonth ? d.toLocaleDateString("en-IN", { month: "long", year: "numeric" }) : d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }),
    };
  });
}
