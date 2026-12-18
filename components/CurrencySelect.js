"use client";

import { CURRENCIES, currencyName } from "@/lib/currency";

// A <select> of currencies (common ones first). Keeps an unknown saved code selectable.
export default function CurrencySelect({ value, onChange, ...rest }) {
  const known = CURRENCIES.some((c) => c.code === value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {!known && value && <option value={value}>{value}</option>}
      {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
    </select>
  );
}

export { currencyName };
