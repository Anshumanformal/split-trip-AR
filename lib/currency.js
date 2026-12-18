// Currencies a trip or an expense can be in. `rates: true` means Frankfurter (European Central
// Bank reference rates, free, no key) has rates for it; others need the rate typed in.
export const CURRENCIES = [
  ["INR", "Indian rupee", true], ["USD", "US dollar", true], ["EUR", "Euro", true], ["GBP", "British pound", true],
  ["AED", "UAE dirham"], ["AUD", "Australian dollar", true], ["BDT", "Bangladeshi taka"], ["BHD", "Bahraini dinar"],
  ["BRL", "Brazilian real", true], ["BTN", "Bhutanese ngultrum"], ["CAD", "Canadian dollar", true], ["CHF", "Swiss franc", true],
  ["CNY", "Chinese yuan", true], ["CZK", "Czech koruna", true], ["DKK", "Danish krone", true], ["EGP", "Egyptian pound"],
  ["HKD", "Hong Kong dollar", true], ["HUF", "Hungarian forint", true], ["IDR", "Indonesian rupiah", true], ["ILS", "Israeli shekel", true],
  ["ISK", "Icelandic króna", true], ["JPY", "Japanese yen", true], ["KES", "Kenyan shilling"], ["KRW", "South Korean won", true],
  ["KWD", "Kuwaiti dinar"], ["LKR", "Sri Lankan rupee"], ["MVR", "Maldivian rufiyaa"], ["MXN", "Mexican peso", true],
  ["MYR", "Malaysian ringgit", true], ["NOK", "Norwegian krone", true], ["NPR", "Nepalese rupee"], ["NZD", "New Zealand dollar", true],
  ["OMR", "Omani rial"], ["PHP", "Philippine peso", true], ["PKR", "Pakistani rupee"], ["PLN", "Polish złoty", true],
  ["QAR", "Qatari riyal"], ["RON", "Romanian leu", true], ["SAR", "Saudi riyal"], ["SEK", "Swedish krona", true],
  ["SGD", "Singapore dollar", true], ["THB", "Thai baht", true], ["TRY", "Turkish lira", true], ["TWD", "Taiwan dollar"],
  ["VND", "Vietnamese dong"], ["ZAR", "South African rand", true],
].map(([code, name, rates]) => ({ code, name, rates: Boolean(rates) }));

export const DEFAULT_CURRENCY = "INR";
export const isCurrencyCode = (c) => typeof c === "string" && /^[A-Z]{3}$/.test(c);
const byCode = new Map(CURRENCIES.map((c) => [c.code, c]));
export const currencyName = (code) => byCode.get(code)?.name ?? code;
export const hasLiveRates = (from, to) => Boolean(byCode.get(from)?.rates && byCode.get(to)?.rates);

// Short symbol for an input prefix, e.g. "₹", "$", "€", "CHF".
export function currencySymbol(code) {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: code, currencyDisplay: "narrowSymbol" })
      .formatToParts(0).find((p) => p.type === "currency")?.value ?? code;
  } catch {
    return code;
  }
}

// Rate to convert 1 `from` into `to` on `date` (YYYY-MM-DD; future dates use the latest rate).
// Resolves to { rate, date } where date is the day the rate is from (weekends use Friday's).
export async function fetchRate(from, to, date, { signal } = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const day = !date || date >= today ? "latest" : date;
  const res = await fetch(`https://api.frankfurter.dev/v1/${day}?base=${from}&symbols=${to}`, { signal });
  if (!res.ok) throw new Error("No exchange rate available");
  const body = await res.json();
  const rate = body?.rates?.[to];
  if (!(typeof rate === "number" && rate > 0)) throw new Error("No exchange rate available");
  return { rate, date: body.date };
}

// Rates are kept to 6 significant decimals (the database stores 10).
export const roundRate = (r) => Math.round(r * 1e6) / 1e6;
