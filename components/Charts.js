import { useMoney } from "@/lib/useMoney";

// Lightweight CSS charts for real data only. Values are rupees.
export function BarChart({ data, label }) {
  const money = useMoney();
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
  const money = useMoney();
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

// Pure bucketing logic lives in lib/report.js so it can be unit-tested.
export { spendingSeries } from "@/lib/report";
