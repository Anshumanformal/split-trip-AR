import { money, prettyDate } from "./format.js";
import { upiLink } from "./upi.js";

// Plain-text trip summary for WhatsApp or any share sheet.
// payments: [{ from, to, amount (in trip currency units), upi?, payeeName? }] between families.
// inside: [{ family, payments }] for in-family payments. Dates are "yyyy-mm-dd".
export function summaryText({ tripName, currency = "INR", totalSpent = 0, firstDate, lastDate, payments = [], inside = [] }) {
  const lines = [`${tripName}`];
  const from = prettyDate(firstDate), to = prettyDate(lastDate);
  if (from) lines.push(from === to || !to ? from : `${from} – ${to}`);
  lines.push(`Total spent: ${money(totalSpent, currency)}`, "");
  const line = (p) => {
    const out = [`${p.from} pays ${p.to} ${money(p.amount, currency)}`];
    if (currency === "INR" && p.upi) out.push(`  Pay: ${upiLink({ upi: p.upi, name: p.payeeName || p.to, amount: p.amount, note: `SplitTripAR: ${tripName}` })}`);
    return out;
  };
  const groups = inside.filter((g) => g.payments.length);
  if (!payments.length && !groups.length) {
    lines.push("Everyone is settled up.");
  } else {
    lines.push("Settle up:");
    payments.forEach((p) => lines.push(...line(p)));
    for (const g of groups) {
      lines.push("", `Inside ${g.family}:`);
      g.payments.forEach((p) => lines.push(...line(p)));
    }
  }
  return lines.join("\n");
}

// Share text with the device's share sheet when there is one; else WhatsApp.
// Returns "shared" | "cancelled" | "whatsapp".
export async function shareText(text, nav = typeof navigator === "undefined" ? null : navigator, win = typeof window === "undefined" ? null : window) {
  if (nav?.share) {
    try {
      await nav.share({ text });
      return "shared";
    } catch (e) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  win?.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  return "whatsapp";
}

// Share-link token: new links keep it in the URL fragment (#token), which browsers never send to
// servers. Old links used ?token=; both are accepted.
export const shareLinkPath = (token) => `/t/#${encodeURIComponent(token)}`;

export function tokenFromLocation(search = "", hash = "") {
  const h = String(hash).replace(/^#/, "");
  if (h) {
    const named = new URLSearchParams(h).get("token");
    const t = named ?? (h.includes("=") ? "" : decodeURIComponent(h));
    if (t) return t;
  }
  return new URLSearchParams(search).get("token") || "";
}
