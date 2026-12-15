// UPI helpers for settle-up payments. The app never moves money: it only opens a UPI app
// (or shows a QR code) pre-filled with the receiver's UPI ID and the amount.

// Same rule as people.upi_id in supabase/schema.sql.
const UPI_RE = /^[a-z0-9._-]{2,}@[a-z][a-z0-9.-]{1,63}$/;

export const normUpi = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");

/** Error message for an entered UPI ID, or "" when it's valid. Empty input is an error. */
export function upiError(v) {
  const u = normUpi(v);
  if (!u) return "Enter a UPI ID.";
  if (u.length > 100 || !UPI_RE.test(u)) return "Enter a valid UPI ID, like name@okaxis.";
  return "";
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Query string for a UPI payment. amount is in rupees. */
export function upiQuery({ upi, name, amount, note }) {
  const q = new URLSearchParams();
  q.set("pa", normUpi(upi));
  if (name) q.set("pn", clip(String(name), 50));
  q.set("am", (Math.round(amount * 100) / 100).toFixed(2));
  q.set("cu", "INR");
  if (note) q.set("tn", clip(String(note), 50));
  // Some UPI apps show "+" literally or don't decode "%40" in the UPI ID.
  return q.toString().replace(/\+/g, "%20").replace(/%40/g, "@");
}

/** Generic UPI link: Android opens its UPI app picker; also what QR codes contain. */
export const upiLink = (p) => `upi://pay?${upiQuery(p)}`;

/** iPhone has no app picker for upi://, so each app is opened through its own link. */
export function iosAppLinks(p) {
  const q = upiQuery(p);
  return [
    { name: "Google Pay", href: `gpay://upi/pay?${q}` },
    { name: "PhonePe", href: `phonepe://pay?${q}` },
    { name: "Paytm", href: `paytmmp://pay?${q}` },
    { name: "Other UPI app", href: `upi://pay?${q}` },
  ];
}

/** "android" | "ios" | "desktop", from the browser. */
export function detectPlatform(nav = typeof navigator === "undefined" ? null : navigator) {
  if (!nav) return "desktop";
  const ua = nav.userAgent || "";
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && nav.maxTouchPoints > 1)) return "ios";
  return "desktop";
}
